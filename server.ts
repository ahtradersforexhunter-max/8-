import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import dotenv from 'dotenv';
import { ThinkingLevel } from '@google/genai';
import { fetchLiveMarkets, fetchLiveNews, fetchLivePlaces, fetchLiveWeather, fetchLiveWebResearch } from './server/liveIntel';
import {
  CORE_GEMINI_MODELS,
  MODEL_FALLBACK_CHAIN,
  executeWithKeyFailover,
  fetchVerifiedGeminiModels,
  formatPublicGeminiError,
  getPrimaryGeminiKey,
  hasConfiguredGeminiKeys,
  isStrictAuthError,
  runWithModelAndKeyFailover,
  sortCandidateModelsByCooldown,
  withTimeout,
} from './server/geminiPool';
import {
  WORKSPACE_ROOT,
  RUNTIME_STATE_DIR,
  decryptSecret,
  encryptSecret,
  ensureWorkspaceSeeded,
  evaluateBackendSecurityPolicy,
  normalizePhone,
  resolveSafeWorkspacePath,
  sanitizePublicError,
  validateExternalUrl,
} from './server/securityVault';
import {
  GEMINI_TTS_FALLBACK_MODEL,
  GEMINI_TTS_PRIMARY_MODEL,
  getTtsCooldownSnapshot,
  getTtsProvidersStatus,
  synthesizeGeminiSpeech,
  transcribeGeminiAudio,
} from './server/voiceService';
import {
  loadActiveAutonomousTask,
  planNextLaptopStep,
  saveActiveAutonomousTask,
  type ActiveAutonomousTaskState,
  type AutonomousStepHistoryItem,
} from './server/laptopPlanner';

const execFileAsync = promisify(execFile);

dotenv.config();

const PORT = 3000;
const PUBLIC_AUDIO_DIR = path.resolve(process.cwd(), 'public', 'assets', 'audio');
const PUBLIC_AISTUDIO_AUDIO_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');
const DEFAULT_AUTHORIZED_TRACK_FILE =
  'A_premium_futuristic__1-1796296428045_acc87f24.mp3';

async function startServer() {
  await ensureWorkspaceSeeded();
  await fs.mkdir(PUBLIC_AUDIO_DIR, { recursive: true }).catch(() => null);

  const app = express();
  app.use(express.json({ limit: '50mb' }));

  // 0. Backend & Provider Readiness Health
  app.get('/api/health', async (_req, res) => {
    const geminiConfigured = hasConfiguredGeminiKeys();
    const whatsappCloudConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    const snapshot = geminiConfigured ? await fetchVerifiedGeminiModels(false) : null;
    res.json({
      ok: true,
      brainCoreProvider: 'gemini',
      voiceProvider: 'gemini-voice-tts',
      geminiConfigured,
      geminiImageConfigured: geminiConfigured,
      resolvedChatModel: 'gemini-4-hydrogen',
      ttsPrimaryModel: GEMINI_TTS_PRIMARY_MODEL,
      ttsFallbackModel: GEMINI_TTS_FALLBACK_MODEL,
      ttsModelsVerification: snapshot
        ? {
            ok: snapshot.ok,
            primaryListed: snapshot.ttsPrimaryListed,
            fallbackListed: snapshot.ttsFallbackListed,
            error: snapshot.error || null,
          }
        : { ok: false, primaryListed: false, fallbackListed: false, error: 'Voice service not configured.' },
      workspaceReady: true,
      whatsappCloudConfigured,
      platform: os.platform(),
      timestamp: Date.now(),
    });
  });

  // 1. Live System Telemetry
  let prevCpuTimes = os.cpus().map((c) => ({ ...c.times }));

  app.get('/api/system/telemetry', async (_req, res) => {
    try {
      const currentCpus = os.cpus();
      let idleDiff = 0;
      let totalDiff = 0;

      currentCpus.forEach((cpu, idx) => {
        const prev = prevCpuTimes[idx] || cpu.times;
        const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
        const currTotal =
          cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
        idleDiff += Math.max(0, cpu.times.idle - prev.idle);
        totalDiff += Math.max(1, currTotal - prevTotal);
      });
      prevCpuTimes = currentCpus.map((c) => ({ ...c.times }));

      const cpuPercent = Math.min(
        99,
        Math.max(4, Math.round((1 - idleDiff / Math.max(1, totalDiff)) * 100))
      );
      const totalMemGb = +(os.totalmem() / 1024 ** 3).toFixed(1);
      const freeMemGb = +(os.freemem() / 1024 ** 3).toFixed(1);
      const usedMemGb = +(totalMemGb - freeMemGb).toFixed(1);
      const memPercent = Math.round((usedMemGb / Math.max(0.1, totalMemGb)) * 100);

      let workspaceBytes = 0;
      let workspaceFileCount = 0;
      async function walkSize(dir: string) {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walkSize(full);
          } else {
            const st = await fs.stat(full);
            workspaceBytes += st.size;
            workspaceFileCount += 1;
          }
        }
      }
      await walkSize(WORKSPACE_ROOT);

      res.json({
        cpuPercent,
        cpuCores: currentCpus.length,
        cpuModel: currentCpus[0]?.model || 'Host CPU',
        usedMemGb,
        totalMemGb,
        memPercent,
        workspaceBytes,
        workspaceFileCount,
        uptimeSeconds: Math.round(os.uptime()),
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        timestamp: Date.now(),
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Telemetry failed' });
    }
  });

  // 2. Dynamic Gemini Models List + TTS Availability Check
  app.get('/api/models/gemini', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const snapshot = await fetchVerifiedGeminiModels(forceRefresh);
      if (!snapshot.configured) {
        return res.status(503).json({
          models: CORE_GEMINI_MODELS,
          error: snapshot.error || 'Assistant service is not configured yet.',
          code: 'NOT_CONFIGURED',
          fetchedAt: snapshot.fetchedAt,
        });
      }
      const primaryCooldown = getTtsCooldownSnapshot(GEMINI_TTS_PRIMARY_MODEL);
      const fallbackCooldown = getTtsCooldownSnapshot(GEMINI_TTS_FALLBACK_MODEL);
      res.json({
        models: snapshot.models,
        ttsModels: [
          {
            id: GEMINI_TTS_PRIMARY_MODEL,
            role: 'primary',
            available: snapshot.ttsPrimaryListed || snapshot.configured,
            verifiedViaApi: snapshot.ttsPrimaryListed,
            quotaExhausted: primaryCooldown.quotaExhausted,
            lastError: primaryCooldown.lastError,
          },
          {
            id: GEMINI_TTS_FALLBACK_MODEL,
            role: 'fallback',
            available: snapshot.ttsFallbackListed || snapshot.configured,
            verifiedViaApi: snapshot.ttsFallbackListed,
            quotaExhausted: fallbackCooldown.quotaExhausted,
            lastError: fallbackCooldown.lastError,
          },
        ],
        fetchedAt: snapshot.fetchedAt,
      });
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      res.status(formatted.status).json({
        models: CORE_GEMINI_MODELS,
        error: formatted.message,
        code: formatted.code,
      });
    }
  });

  // 3. Multi-Turn Brain Core Chat via Google Gemini (with SSE Streaming, Search & Maps Grounding)
  app.post('/api/ai/chat', async (req, res) => {
    const wantsStream = Boolean(req.body?.stream);
    const sendStreamEvent = (obj: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(obj)}\n\n`);
      }
    };

    try {
      const {
        messages = [],
        model = 'gemini-4-hydrogen',
        mode = 'balanced',
        voiceMode = false,
        language = 'roman-ur',
        memories = [],
        notes = [],
        location,
        attachment,
        customAssistant,
      } = req.body as {
        messages: Array<{ role: 'user' | 'assistant'; content: string }>;
        model?: string;
        mode?: 'fast' | 'balanced' | 'deep' | 'vision' | 'search' | 'maps';
        voiceMode?: boolean;
        language?: 'en' | 'ur' | 'roman-ur';
        memories?: Array<{ title: string; content: string; category: string }>;
        notes?: Array<{ title: string; content: string }>;
        location?: { latitude: number; longitude: number };
        attachment?: { data: string; mimeType: string; name?: string };
        customAssistant?: {
          name: string;
          providerName: string;
          modelId: string;
          baseUrl: string;
          encryptedApiKey?: string;
        };
        stream?: boolean;
      };

      const languageRule =
        language === 'en'
          ? 'Respond in clear English unless the user speaks Urdu or Roman Urdu, in which case reply in natural Roman Urdu (written in English alphabet).'
          : language === 'ur'
            ? 'Respond in natural Urdu script (اردو). Keep replies clear and friendly.'
            : 'IMPORTANT LANGUAGE RULE: Write your entire visible reply text in natural Roman Urdu using English letters (for example: "Main bilkul theek hoon, bataiye kya kaam karna hai?"). Do NOT reply in full English sentences unless the user explicitly asks to speak English.';

      const voiceDirective = voiceMode
        ? `\nVoice Conversation Mode: Keep replies concise, natural, conversational, and free of filler phrases or markdown symbols. ${
            language === 'roman-ur'
              ? 'At the very end of your reply, append [[SPEAK_URDU:<exact same reply translated into natural Urdu script اردو>]] so the voice synthesizer speaks pure Urdu aloud while the chat box displays Roman Urdu text.'
              : ''
          }`
        : language === 'roman-ur'
          ? '\nAt the very end of your reply, append [[SPEAK_URDU:<exact same reply translated into natural Urdu script اردو>]] so audio playback speaks Urdu.'
          : '';

      const memoryContext =
        memories.length > 0
          ? `\n\nSaved User Memories:\n${memories
              .slice(0, 20)
              .map((m) => `- [${m.category}] ${m.title}: ${m.content}`)
              .join('\n')}`
          : '';

      const knowledgeContext =
        notes.length > 0
          ? `\n\nKnowledge Hub Documents:\n${notes
              .slice(0, 8)
              .map((n) => `- ${n.title}: ${n.content.slice(0, 500)}`)
              .join('\n')}`
          : '';

      const systemInstruction = `You are SENTEX AI, an intelligent personal AI assistant and autonomous Windows laptop command center powered by Google Gemini.
${languageRule}${voiceDirective}
You coordinate conversation context, saved memories, full laptop automation, live research, coding, file management (Pictures, Gallery, Videos, Documents, Downloads, Desktop, Code), screen analysis, and voice switching ("set male voice" / "set female voice").
CRITICAL EXECUTION, SAFETY & HONESTY RULE:
- When the user gives a direct safe command, act immediately using action tags without unnecessary follow-up questions.
- ALWAYS ask clear confirmation before permanently deleting important files, performing sensitive system modifications, making payments/financial transfers, running arbitrary terminal/code commands, or sharing private/sensitive user information.
- NEVER invent live prices, exchange rates, weather readings, or news dates. Use live grounding or report honestly if live data is unavailable.
- NEVER pretend an action succeeded when it did not, and NEVER pretend a PC action ran unless you emit the exact action tag below:
  * Website: [[OPEN_URL:https://exact-url-here]]
  * App launch / close: [[OPEN_APP:<app_name>]] or [[CLOSE_APP:<app_name>]]
  * Open folder: [[OPEN_FOLDER:Pictures|Gallery|Videos|Documents|Downloads|Desktop]]
  * Create folder: [[MKDIR:Desktop/<folder_name>]]
  * Create/edit file: [[CREATE_FILE:Documents/<filename>|<file content>]]
  * Move or copy file/folder: [[MOVE_PATH:<src>|<dst>]] or [[COPY_PATH:<src>|<dst>]]
  * Desktop shortcut: [[CREATE_SHORTCUT:Documents/<filename>|<shortcut title>]]
  * Download file from URL: [[DOWNLOAD_FILE:<https-url>|<Downloads|Pictures>]]
  * Mouse & keyboard: [[MOUSE_MOVE:x,y]], [[MOUSE_CLICK:left|right,x,y]], [[KEY_TYPE:<text>]], [[HOTKEY:ctrl+s]]
  * See & analyze screen: [[SCREENSHOT]]
  * Generate image (auto-saved to Pictures & Visual Hub): [[GENERATE_IMAGE:<detailed English prompt>]]
  * Multi-step autonomous laptop task: [[AUTONOMOUS_TASK:<clear multi-step goal>]]
  * Approval-gated destructive/shell: [[DELETE_PATH:<path>]] or [[RUN_SHELL:<command>]]
- If the user asks for an interactive web app, dashboard widget, calculator, or HTML preview right in chat, include a clean self-contained \`\`\`html code block so SENTEX renders it inside a sandboxed preview card directly below your message.
- If the user asks you to generate, draw, or create an image/artwork/diagram, emit \`[[GENERATE_IMAGE:<detailed English prompt>]]\`.
- Always place any [[SPEAK_URDU:...]] tag at the very end after all action tags.
When the user says "Remember this", "yaad rakhna", or asks you to save a preference/fact, confirm clearly in one sentence that it is saved to Memory.${memoryContext}${knowledgeContext}`;

      // Custom OpenAI-compatible provider branch
      if (customAssistant && customAssistant.baseUrl && customAssistant.modelId) {
        const parsedUrl = validateExternalUrl(customAssistant.baseUrl);
        const endpoint = parsedUrl.toString().replace(/\/+$/, '') + '/chat/completions';
        const customKey = customAssistant.encryptedApiKey
          ? decryptSecret(customAssistant.encryptedApiKey)
          : '';

        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(customKey ? { Authorization: `Bearer ${customKey}` } : {}),
          },
          body: JSON.stringify({
            model: customAssistant.modelId,
            messages: [
              { role: 'system', content: systemInstruction },
              ...messages.map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (!upstream.ok) {
          return res.status(upstream.status).json({
            error: `Custom assistant provider could not complete the request (status ${upstream.status}).`,
          });
        }

        const data = (await upstream.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const reply = data.choices?.[0]?.message?.content || 'No response returned by custom model.';
        if (wantsStream) {
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          sendStreamEvent({ type: 'delta', delta: reply });
          sendStreamEvent({
            type: 'done',
            text: reply,
            modelUsed: `${customAssistant.providerName}/${customAssistant.modelId}`,
            groundingLinks: [],
          });
          return res.end();
        }
        return res.json({
          text: reply,
          modelUsed: `${customAssistant.providerName}/${customAssistant.modelId}`,
          groundingLinks: [],
        });
      }

      if (!hasConfiguredGeminiKeys()) {
        const notCfg = {
          code: 'NOT_CONFIGURED',
          error: 'Assistant service is not ready yet. Please configure backend AI credentials.',
        };
        if (wantsStream) {
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          sendStreamEvent({ type: 'error', status: 503, ...notCfg });
          return res.end();
        }
        return res.status(503).json(notCfg);
      }

      let selectedModel = model || 'gemini-4-hydrogen';
      if (voiceMode || mode === 'fast') selectedModel = 'gemini-3.1-flash-lite';
      else if (mode === 'deep') selectedModel = 'gemini-4-carbon';
      else if (mode === 'vision' || attachment?.mimeType?.startsWith('image/')) selectedModel = 'gemini-4-neon';
      else if (mode === 'search' || mode === 'maps') selectedModel = 'gemini-4-hydrogen';

      const contents = messages.map((m, index) => {
        const isLastUser = index === messages.length - 1 && m.role === 'user';
        const parts: Array<Record<string, unknown>> = [{ text: m.content }];
        if (isLastUser && attachment?.data && attachment?.mimeType) {
          if (attachment.mimeType.startsWith('image/') || attachment.mimeType.startsWith('audio/') || attachment.mimeType === 'application/pdf') {
            parts.unshift({
              inlineData: {
                data: attachment.data,
                mimeType: attachment.mimeType,
              },
            });
          } else {
            try {
              const decodedText = Buffer.from(attachment.data, 'base64').toString('utf8').slice(0, 12000);
              if (decodedText) {
                parts[0] = { text: `${m.content}\n\n[Attached File: ${attachment.name || 'document'}]\n${decodedText}` };
              }
            } catch {
              // ignore non-utf8 attachments
            }
          }
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      });

      const buildModelConfig = (candidateModel: string): Record<string, unknown> => {
        const config: Record<string, unknown> = {
          systemInstruction,
        };
        if (mode === 'search') {
          config.tools = [{ googleSearch: {} }];
        } else if (mode === 'maps') {
          config.tools = [{ googleMaps: {} }];
          if (location?.latitude && location?.longitude) {
            config.toolConfig = {
              retrievalConfig: {
                latLng: {
                  latitude: location.latitude,
                  longitude: location.longitude,
                },
              },
            };
          }
        }
        if (candidateModel === 'gemini-4-carbon' && mode === 'deep') {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        return config;
      };

      const extractGroundingLinks = (chunks: Array<Record<string, any>>) => {
        const links: Array<{ type: 'web' | 'maps'; title: string; uri: string; snippet?: string }> = [];
        for (const chunk of chunks) {
          if (chunk.web?.uri) {
            links.push({
              type: 'web',
              title: chunk.web.title || chunk.web.uri,
              uri: chunk.web.uri,
            });
          }
          if (chunk.maps?.uri) {
            const snippet = chunk.maps.placeAnswerSources?.reviewSnippets?.[0]?.content || undefined;
            links.push({
              type: 'maps',
              title: chunk.maps.title || 'Google Maps Place',
              uri: chunk.maps.uri,
              snippet,
            });
          }
        }
        return links;
      };

      const perAttemptTimeout =
        voiceMode || mode === 'fast'
          ? 6500
          : mode === 'deep' || mode === 'search' || mode === 'maps' || Boolean(attachment)
            ? 10500
            : 7500;

      const searchCandidates =
        mode === 'search'
          ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
          : mode === 'maps'
            ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
            : undefined;

      if (wantsStream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        const rawCandidates = Array.from(
          new Set(
            searchCandidates ||
              MODEL_FALLBACK_CHAIN[selectedModel] || [
                selectedModel,
                'gemini-4-hydrogen',
                'gemini-3.5-flash-lite',
                'gemini-3.1-flash-lite',
              ]
          )
        ).slice(0, 4);
        const candidates = sortCandidateModelsByCooldown(rawCandidates);

        let streamed = false;
        let lastStreamErr: unknown = null;

        for (const candidateModel of candidates) {
          let emittedAnyDelta = false;
          try {
            const { result: finalPayload } = await executeWithKeyFailover(
              async (slot) => {
                const streamResp = await withTimeout(
                  slot.v1Client.models.generateContentStream({
                    model: candidateModel,
                    contents,
                    config: buildModelConfig(candidateModel),
                  }),
                  perAttemptTimeout,
                  `stream-${candidateModel}`
                );
                let accumulated = '';
                let groundingChunks: Array<Record<string, any>> = [];
                for await (const chunk of streamResp) {
                  const delta = chunk.text || '';
                  if (delta) {
                    emittedAnyDelta = true;
                    accumulated += delta;
                    sendStreamEvent({ type: 'delta', delta });
                  }
                  const cg = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
                  if (Array.isArray(cg) && cg.length > 0) {
                    groundingChunks = cg as Array<Record<string, any>>;
                  }
                }
                return { accumulated, groundingChunks };
              },
              { timeoutMs: perAttemptTimeout + 2500, label: candidateModel }
            );

            sendStreamEvent({
              type: 'done',
              text: finalPayload.accumulated,
              modelUsed: candidateModel,
              groundingLinks: extractGroundingLinks(finalPayload.groundingChunks),
            });
            streamed = true;
            return res.end();
          } catch (streamErr) {
            lastStreamErr = streamErr;
            if (emittedAnyDelta) {
              break;
            }
          }
        }

        if (!streamed && mode === 'search') {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
          const liveResearch = await fetchLiveWebResearch(lastUserMsg);
          if (liveResearch.status === 'live' && liveResearch.sources.length > 0) {
            sendStreamEvent({ type: 'delta', delta: liveResearch.summary });
            sendStreamEvent({
              type: 'done',
              text: liveResearch.summary,
              modelUsed: 'live-web-search',
              groundingLinks: liveResearch.sources.map((s) => ({
                type: 'web' as const,
                title: s.title,
                uri: s.url,
                snippet: s.snippet,
              })),
            });
            return res.end();
          }
        }

        if (!streamed && mode === 'maps') {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
          const livePlaces = await fetchLivePlaces(lastUserMsg, location?.latitude, location?.longitude);
          if (livePlaces.status === 'live' && livePlaces.sources.length > 0) {
            sendStreamEvent({ type: 'delta', delta: livePlaces.summary });
            sendStreamEvent({
              type: 'done',
              text: livePlaces.summary,
              modelUsed: 'openstreetmap-nominatim',
              groundingLinks: livePlaces.sources.map((s) => ({
                type: 'maps' as const,
                title: s.title,
                uri: s.url,
                snippet: s.snippet,
              })),
            });
            return res.end();
          }
        }

        if (!streamed) {
          // One fast non-streaming rescue attempt on ultra-fast flash-lite before surfacing an error
          try {
            const { result: rescueRes, usedModel: rescueModel } = await runWithModelAndKeyFailover(
              'gemini-3.1-flash-lite',
              async (candidateModel, slot) =>
                await slot.v1Client.models.generateContent({
                  model: candidateModel,
                  contents,
                  config: { systemInstruction },
                }),
              ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'],
              6500
            );
            const rescueText = rescueRes.text || '';
            if (rescueText) {
              sendStreamEvent({ type: 'delta', delta: rescueText });
              sendStreamEvent({
                type: 'done',
                text: rescueText,
                modelUsed: rescueModel,
                groundingLinks: [],
              });
              return res.end();
            }
          } catch {
            // fall through to public error event
          }

          const formatted = formatPublicGeminiError(lastStreamErr);
          sendStreamEvent({ type: 'error', status: formatted.status, code: formatted.code, error: formatted.message });
          return res.end();
        }
      }

      try {
        const { result: response, usedModel } = await runWithModelAndKeyFailover(
          selectedModel,
          async (candidateModel, slot) =>
            await slot.v1Client.models.generateContent({
              model: candidateModel,
              contents,
              config: buildModelConfig(candidateModel),
            }),
          searchCandidates,
          perAttemptTimeout
        );

        const chunks = (response.candidates?.[0]?.groundingMetadata?.groundingChunks || []) as Array<Record<string, any>>;
        return res.json({
          text: response.text || '',
          modelUsed: usedModel,
          groundingLinks: extractGroundingLinks(chunks),
        });
      } catch (primaryErr) {
        if (mode === 'search') {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
          const liveResearch = await fetchLiveWebResearch(lastUserMsg);
          if (liveResearch.status === 'live' && liveResearch.sources.length > 0) {
            const groundedPrompt = `Live verified internet search results retrieved right now for "${liveResearch.query}":\n\n${liveResearch.sources
              .map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`)
              .join('\n\n')}\n\nSynthesize a clear, accurate answer to the user's question ("${lastUserMsg}") grounded strictly in these retrieved facts. Do not invent facts outside them.`;
            try {
              const { result: synthRes, usedModel } = await runWithModelAndKeyFailover(
                'gemini-3.5-flash-lite',
                async (candidateModel, slot) =>
                  await slot.v1Client.models.generateContent({
                    model: candidateModel,
                    contents: [{ role: 'user', parts: [{ text: groundedPrompt }] }],
                    config: { systemInstruction },
                  }),
                ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
                10000
              );
              return res.json({
                text: synthRes.text || liveResearch.summary,
                modelUsed: `${usedModel} + Live Web`,
                groundingLinks: liveResearch.sources.map((s) => ({
                  type: 'web' as const,
                  title: s.title,
                  uri: s.url,
                  snippet: s.snippet,
                })),
              });
            } catch {
              return res.json({
                text: liveResearch.summary,
                modelUsed: 'live-web-search',
                groundingLinks: liveResearch.sources.map((s) => ({
                  type: 'web' as const,
                  title: s.title,
                  uri: s.url,
                  snippet: s.snippet,
                })),
              });
            }
          }
        }
        if (mode === 'maps') {
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
          const livePlaces = await fetchLivePlaces(lastUserMsg, location?.latitude, location?.longitude);
          if (livePlaces.status === 'live' && livePlaces.sources.length > 0) {
            const placePrompt = `Live verified OpenStreetMap location results retrieved right now for "${livePlaces.query}":\n\n${livePlaces.sources
              .map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`)
              .join('\n\n')}\n\nAnswer the user's location query ("${lastUserMsg}") clearly using only these verified places.`;
            try {
              const { result: synthRes, usedModel } = await runWithModelAndKeyFailover(
                'gemini-3.5-flash-lite',
                async (candidateModel, slot) =>
                  await slot.v1Client.models.generateContent({
                    model: candidateModel,
                    contents: [{ role: 'user', parts: [{ text: placePrompt }] }],
                    config: { systemInstruction },
                  }),
                ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
                10000
              );
              return res.json({
                text: synthRes.text || livePlaces.summary,
                modelUsed: `${usedModel} + OpenStreetMap`,
                groundingLinks: livePlaces.sources.map((s) => ({
                  type: 'maps' as const,
                  title: s.title,
                  uri: s.url,
                  snippet: s.snippet,
                })),
              });
            } catch {
              return res.json({
                text: livePlaces.summary,
                modelUsed: 'openstreetmap-nominatim',
                groundingLinks: livePlaces.sources.map((s) => ({
                  type: 'maps' as const,
                  title: s.title,
                  uri: s.url,
                  snippet: s.snippet,
                })),
              });
            }
          }
        }
        throw primaryErr;
      }
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      if (wantsStream && res.headersSent) {
        sendStreamEvent({ type: 'error', status: formatted.status, code: formatted.code, error: formatted.message });
        return res.end();
      }
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 4. Image Understanding via Google Gemini with Retry & Multi-Key Failover
  app.post('/api/ai/analyze-image', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = 'image/png',
        prompt = 'Analyze this image in detail.',
        model = 'gemini-4-neon',
      } = req.body as {
        imageBase64: string;
        mimeType?: string;
        prompt?: string;
        model?: string;
      };

      if (!imageBase64) {
        return res.status(400).json({ error: 'Image payload is required.' });
      }

      const cleanB64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      const { result: response, usedModel } = await runWithModelAndKeyFailover(
        model,
        async (candidateModel, slot) =>
          await slot.v1Client.models.generateContent({
            model: candidateModel,
            contents: {
              parts: [
                { inlineData: { data: cleanB64, mimeType } },
                { text: prompt },
              ],
            },
          }),
        [model, 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        9000
      );

      res.json({ text: response.text || '', modelUsed: usedModel });
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 5. Image Generation Providers & Multi-Provider Generation / Editing (No Retry Spam on Quota Exhaustion)
  type ImageProviderId = 'gemini' | 'openai' | 'together' | 'stability' | 'huggingface' | 'fal';

  interface ImageProviderStatus {
    id: ImageProviderId;
    name: string;
    configured: boolean;
    defaultModel: string;
    supportsEdit: boolean;
    envHint: string;
  }

  function getImageProvidersStatus(): ImageProviderStatus[] {
    return [
      {
        id: 'gemini',
        name: 'Google Gemini Image',
        configured: hasConfiguredGeminiKeys(),
        defaultModel: 'gemini-3.1-flash-lite-image',
        supportsEdit: true,
        envHint: '',
      },
      {
        id: 'openai',
        name: 'OpenAI Images',
        configured: Boolean(process.env.OPENAI_API_KEY?.trim()),
        defaultModel: 'gpt-image-1',
        supportsEdit: true,
        envHint: '',
      },
      {
        id: 'together',
        name: 'Together AI (FLUX)',
        configured: Boolean(process.env.TOGETHER_API_KEY?.trim()),
        defaultModel: 'black-forest-labs/FLUX.1-schnell-Free',
        supportsEdit: false,
        envHint: '',
      },
      {
        id: 'stability',
        name: 'Stability AI',
        configured: Boolean(process.env.STABILITY_API_KEY?.trim()),
        defaultModel: 'stable-image-core',
        supportsEdit: false,
        envHint: '',
      },
      {
        id: 'huggingface',
        name: 'Hugging Face (FLUX)',
        configured: Boolean((process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim()),
        defaultModel: 'black-forest-labs/FLUX.1-schnell',
        supportsEdit: false,
        envHint: '',
      },
      {
        id: 'fal',
        name: 'Fal.ai (FLUX)',
        configured: Boolean(process.env.FAL_KEY?.trim()),
        defaultModel: 'fal-ai/flux/schnell',
        supportsEdit: false,
        envHint: '',
      },
    ];
  }

  class ProviderAttemptError extends Error {
    status: number;
    code: string;
    provider: ImageProviderId;

    constructor(provider: ImageProviderId, status: number, code: string, message: string) {
      super(message);
      this.provider = provider;
      this.status = status;
      this.code = code;
    }
  }

  async function generateViaGeminiImage(params: {
    prompt: string;
    aspectRatio: string;
    imageSize: string;
    model?: string;
    sourceImageBase64?: string;
    sourceMimeType?: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const validGeminiImageModels = [
      'gemini-3.1-flash-lite-image',
      'gemini-nano-banana-2.1',
      'gemini-3-pro-image',
    ];
    const requested = validGeminiImageModels.includes(params.model || '')
      ? (params.model as string)
      : 'gemini-3.1-flash-lite-image';

    const parts: Array<Record<string, unknown>> = [];
    if (params.sourceImageBase64) {
      parts.push({
        inlineData: {
          data: params.sourceImageBase64,
          mimeType: params.sourceMimeType || 'image/png',
        },
      });
    }
    parts.push({ text: params.prompt });

    const imageConfig: Record<string, string> = { aspectRatio: params.aspectRatio };
    if (requested === 'gemini-nano-banana-2.1' || requested === 'gemini-3-pro-image') {
      imageConfig.imageSize = params.imageSize;
    }

    try {
      const { result: response } = await executeWithKeyFailover(
        async (slot) =>
          await slot.v1Client.models.generateContent({
            model: requested,
            contents: { parts },
            config: { imageConfig },
          }),
        { timeoutMs: 30000, label: requested }
      );

      let imageDataUrl: string | null = null;
      let textNotes = '';
      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const mime = part.inlineData.mimeType ?? 'image/png';
          imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          textNotes += part.text;
        }
      }

      if (!imageDataUrl) {
        throw new ProviderAttemptError(
          'gemini',
          502,
          'EMPTY_IMAGE',
          textNotes || 'Image service did not return an image for this prompt.'
        );
      }

      return { imageDataUrl, textNotes, modelUsed: requested, providerUsed: 'gemini' };
    } catch (err) {
      if (err instanceof ProviderAttemptError) throw err;
      const formatted = formatPublicGeminiError(err);
      throw new ProviderAttemptError(
        'gemini',
        formatted.status,
        formatted.code || 'IMAGE_ERROR',
        formatted.message
      );
    }
  }

  async function generateViaOpenAiImage(params: {
    prompt: string;
    aspectRatio: string;
    sourceImageBase64?: string;
    sourceMimeType?: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderAttemptError('openai', 503, 'NOT_CONFIGURED', 'OPENAI_API_KEY is not configured.');
    }

    const size =
      params.aspectRatio === '9:16'
        ? '1024x1536'
        : params.aspectRatio === '1:1'
          ? '1024x1024'
          : '1536x1024';

    if (params.sourceImageBase64) {
      const mime = params.sourceMimeType || 'image/png';
      const rawBuf = Buffer.from(params.sourceImageBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      const form = new FormData();
      form.append('model', 'gpt-image-1');
      form.append('prompt', params.prompt);
      form.append('image', new Blob([rawBuf], { type: mime }), 'source.png');
      const res = await withTimeout(
        fetch('https://api.openai.com/v1/images/edits', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
        }),
        45000,
        'openai-image-edit'
      );
      const data = (await res.json().catch(() => ({}))) as {
        data?: Array<{ b64_json?: string; url?: string }>;
        error?: { message?: string; code?: string };
      };
      if (!res.ok) {
        throw new ProviderAttemptError(
          'openai',
          res.status,
          res.status === 429 ? 'RESOURCE_EXHAUSTED' : data.error?.code || 'OPENAI_ERROR',
          data.error?.message || `OpenAI returned HTTP ${res.status}`
        );
      }
      const b64 = data.data?.[0]?.b64_json;
      if (b64) {
        return {
          imageDataUrl: `data:image/png;base64,${b64}`,
          textNotes: '',
          modelUsed: 'gpt-image-1',
          providerUsed: 'openai',
        };
      }
      throw new ProviderAttemptError('openai', 502, 'EMPTY_IMAGE', 'OpenAI did not return edited image data.');
    }

    const res = await withTimeout(
      fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt: params.prompt,
          size,
        }),
      }),
      45000,
      'openai-image-gen'
    );
    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      error?: { message?: string; code?: string };
    };
    if (!res.ok) {
      throw new ProviderAttemptError(
        'openai',
        res.status,
        res.status === 429 ? 'RESOURCE_EXHAUSTED' : data.error?.code || 'OPENAI_ERROR',
        data.error?.message || `OpenAI returned HTTP ${res.status}`
      );
    }
    const first = data.data?.[0];
    if (first?.b64_json) {
      return {
        imageDataUrl: `data:image/png;base64,${first.b64_json}`,
        textNotes: '',
        modelUsed: 'gpt-image-1',
        providerUsed: 'openai',
      };
    }
    if (first?.url) {
      const imgFetch = await fetch(first.url);
      const contentType = imgFetch.headers.get('content-type') || 'image/png';
      if (imgFetch.ok && contentType.startsWith('image/')) {
        const buf = Buffer.from(await imgFetch.arrayBuffer());
        return {
          imageDataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
          textNotes: '',
          modelUsed: 'gpt-image-1',
          providerUsed: 'openai',
        };
      }
    }
    throw new ProviderAttemptError('openai', 502, 'EMPTY_IMAGE', 'OpenAI did not return image bytes.');
  }

  async function generateViaTogetherImage(params: {
    prompt: string;
    aspectRatio: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const apiKey = process.env.TOGETHER_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderAttemptError('together', 503, 'NOT_CONFIGURED', 'TOGETHER_API_KEY is not configured.');
    }
    const dims =
      params.aspectRatio === '9:16'
        ? { width: 768, height: 1344 }
        : params.aspectRatio === '1:1'
          ? { width: 1024, height: 1024 }
          : params.aspectRatio === '4:3'
            ? { width: 1152, height: 896 }
            : { width: 1344, height: 768 };

    const modelId = 'black-forest-labs/FLUX.1-schnell-Free';
    const res = await withTimeout(
      fetch('https://api.together.xyz/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: modelId,
          prompt: params.prompt,
          width: dims.width,
          height: dims.height,
          steps: 4,
          n: 1,
          response_format: 'b64_json',
        }),
      }),
      45000,
      'together-image-gen'
    );
    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ b64_json?: string; url?: string }>;
      error?: { message?: string; code?: string } | string;
    };
    if (!res.ok) {
      const msg =
        typeof data.error === 'string'
          ? data.error
          : data.error?.message || `Together AI returned HTTP ${res.status}`;
      throw new ProviderAttemptError(
        'together',
        res.status,
        res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'TOGETHER_ERROR',
        msg
      );
    }
    const b64 = data.data?.[0]?.b64_json;
    if (b64) {
      return {
        imageDataUrl: `data:image/png;base64,${b64}`,
        textNotes: '',
        modelUsed: modelId,
        providerUsed: 'together',
      };
    }
    throw new ProviderAttemptError('together', 502, 'EMPTY_IMAGE', 'Together AI returned no image payload.');
  }

  async function generateViaStabilityImage(params: {
    prompt: string;
    aspectRatio: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const apiKey = process.env.STABILITY_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderAttemptError('stability', 503, 'NOT_CONFIGURED', 'STABILITY_API_KEY is not configured.');
    }
    const form = new FormData();
    form.append('prompt', params.prompt);
    form.append('aspect_ratio', params.aspectRatio || '16:9');
    form.append('output_format', 'png');

    const res = await withTimeout(
      fetch('https://api.stability.ai/v2beta/stable-image/generate/core', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        body: form,
      }),
      45000,
      'stability-image-gen'
    );
    const data = (await res.json().catch(() => ({}))) as {
      image?: string;
      errors?: string[];
      message?: string;
    };
    if (!res.ok) {
      throw new ProviderAttemptError(
        'stability',
        res.status,
        res.status === 429 || res.status === 402 ? 'RESOURCE_EXHAUSTED' : 'STABILITY_ERROR',
        data.errors?.join('; ') || data.message || `Stability AI returned HTTP ${res.status}`
      );
    }
    if (!data.image) {
      throw new ProviderAttemptError('stability', 502, 'EMPTY_IMAGE', 'Stability AI returned no image.');
    }
    return {
      imageDataUrl: `data:image/png;base64,${data.image}`,
      textNotes: '',
      modelUsed: 'stable-image-core',
      providerUsed: 'stability',
    };
  }

  async function generateViaHuggingFaceImage(params: {
    prompt: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const token = (process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
    if (!token) {
      throw new ProviderAttemptError('huggingface', 503, 'NOT_CONFIGURED', 'HF_TOKEN is not configured.');
    }
    const modelId = 'black-forest-labs/FLUX.1-schnell';
    const res = await withTimeout(
      fetch(`https://router.huggingface.co/hf-inference/models/${modelId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ inputs: params.prompt }),
      }),
      45000,
      'hf-image-gen'
    );
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.startsWith('image/')) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ProviderAttemptError(
        'huggingface',
        res.status || 502,
        res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'HF_ERROR',
        errJson.error || `Hugging Face returned HTTP ${res.status}`
      );
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      imageDataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
      textNotes: '',
      modelUsed: modelId,
      providerUsed: 'huggingface',
    };
  }

  async function generateViaFalImage(params: {
    prompt: string;
    aspectRatio: string;
  }): Promise<{ imageDataUrl: string; textNotes: string; modelUsed: string; providerUsed: ImageProviderId }> {
    const apiKey = process.env.FAL_KEY?.trim();
    if (!apiKey) {
      throw new ProviderAttemptError('fal', 503, 'NOT_CONFIGURED', 'FAL_KEY is not configured.');
    }
    const imageSize =
      params.aspectRatio === '9:16'
        ? 'portrait_16_9'
        : params.aspectRatio === '1:1'
          ? 'square_hd'
          : params.aspectRatio === '4:3'
            ? 'landscape_4_3'
            : 'landscape_16_9';
    const res = await withTimeout(
      fetch('https://fal.run/fal-ai/flux/schnell', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Key ${apiKey}`,
        },
        body: JSON.stringify({
          prompt: params.prompt,
          image_size: imageSize,
          num_images: 1,
        }),
      }),
      45000,
      'fal-image-gen'
    );
    const data = (await res.json().catch(() => ({}))) as {
      images?: Array<{ url?: string; content_type?: string }>;
      detail?: string;
      message?: string;
    };
    if (!res.ok) {
      throw new ProviderAttemptError(
        'fal',
        res.status,
        res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'FAL_ERROR',
        data.detail || data.message || `Fal.ai returned HTTP ${res.status}`
      );
    }
    const imgUrl = data.images?.[0]?.url;
    if (!imgUrl) {
      throw new ProviderAttemptError('fal', 502, 'EMPTY_IMAGE', 'Fal.ai did not return an image URL.');
    }
    if (imgUrl.startsWith('data:image/')) {
      return { imageDataUrl: imgUrl, textNotes: '', modelUsed: 'fal-ai/flux/schnell', providerUsed: 'fal' };
    }
    const imgFetch = await fetch(imgUrl);
    const mime = imgFetch.headers.get('content-type') || 'image/png';
    if (!imgFetch.ok || !mime.startsWith('image/')) {
      throw new ProviderAttemptError('fal', 502, 'EMPTY_IMAGE', 'Could not download generated image from Fal.ai.');
    }
    const buf = Buffer.from(await imgFetch.arrayBuffer());
    return {
      imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      textNotes: '',
      modelUsed: 'fal-ai/flux/schnell',
      providerUsed: 'fal',
    };
  }

  app.get('/api/ai/image-providers', (_req, res) => {
    const providers = getImageProvidersStatus();
    res.json({
      providers,
      configuredCount: providers.filter((p) => p.configured).length,
    });
  });

  app.post('/api/ai/generate-image', async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio = '16:9',
        imageSize = '1K',
        sourceImageBase64,
        sourceMimeType = 'image/png',
        model = 'gemini-3.1-flash-lite-image',
        provider = 'auto',
      } = req.body as {
        prompt: string;
        aspectRatio?: string;
        imageSize?: string;
        sourceImageBase64?: string;
        sourceMimeType?: string;
        model?: string;
        provider?: 'auto' | ImageProviderId;
      };

      if (!prompt?.trim()) {
        return res.status(400).json({ error: 'Prompt is required.' });
      }

      const allStatuses = getImageProvidersStatus();
      const statusMap = new Map(allStatuses.map((s) => [s.id, s]));

      const candidateOrder: ImageProviderId[] =
        provider && provider !== 'auto'
          ? [provider]
          : allStatuses
              .filter((s) => s.configured && (!sourceImageBase64 || s.supportsEdit))
              .map((s) => s.id);

      if (candidateOrder.length === 0) {
        return res.status(503).json({
          code: 'NO_PROVIDER_CONFIGURED',
          error: 'Image generation is not configured on the server yet.',
          providerErrors: [],
        });
      }

      const providerErrors: Array<{
        provider: ImageProviderId;
        name: string;
        status: number;
        code: string;
        message: string;
      }> = [];

      for (const pid of candidateOrder) {
        const meta = statusMap.get(pid);
        if (!meta?.configured) {
          providerErrors.push({
            provider: pid,
            name: meta?.name || pid,
            status: 503,
            code: 'NOT_CONFIGURED',
            message: `${meta?.name || pid} is not configured yet.`,
          });
          continue;
        }
        if (sourceImageBase64 && !meta.supportsEdit) {
          providerErrors.push({
            provider: pid,
            name: meta.name,
            status: 400,
            code: 'EDIT_UNSUPPORTED',
            message: `${meta.name} does not support image editing.`,
          });
          continue;
        }

        try {
          let result: {
            imageDataUrl: string;
            textNotes: string;
            modelUsed: string;
            providerUsed: ImageProviderId;
          };

          if (pid === 'gemini') {
            result = await generateViaGeminiImage({
              prompt: prompt.trim(),
              aspectRatio,
              imageSize,
              model,
              sourceImageBase64,
              sourceMimeType,
            });
          } else if (pid === 'openai') {
            result = await generateViaOpenAiImage({
              prompt: prompt.trim(),
              aspectRatio,
              sourceImageBase64,
              sourceMimeType,
            });
          } else if (pid === 'together') {
            result = await generateViaTogetherImage({ prompt: prompt.trim(), aspectRatio });
          } else if (pid === 'stability') {
            result = await generateViaStabilityImage({ prompt: prompt.trim(), aspectRatio });
          } else if (pid === 'huggingface') {
            result = await generateViaHuggingFaceImage({ prompt: prompt.trim() });
          } else {
            result = await generateViaFalImage({ prompt: prompt.trim(), aspectRatio });
          }

          return res.json({
            ...result,
            providerName: meta.name,
            attemptedProviders: [...providerErrors.map((e) => e.provider), pid],
          });
        } catch (err) {
          const pErr =
            err instanceof ProviderAttemptError
              ? err
              : new ProviderAttemptError(
                  pid,
                  500,
                  'PROVIDER_ERROR',
                  sanitizePublicError(err, 'Image generation failed.')
                );
          providerErrors.push({
            provider: pid,
            name: meta.name,
            status: pErr.status,
            code: pErr.code,
            message: sanitizePublicError(pErr.message, 'Image generation unavailable.'),
          });
        }
      }

      const hasQuotaExhausted = providerErrors.some(
        (e) => e.status === 429 || e.code === 'RESOURCE_EXHAUSTED'
      );
      const primaryStatus = hasQuotaExhausted ? 429 : providerErrors[0]?.status || 503;
      const primaryCode = hasQuotaExhausted
        ? 'RESOURCE_EXHAUSTED'
        : providerErrors[0]?.code || 'PROVIDERS_UNAVAILABLE';

      console.info(
        `[SENTEX IMAGE] Providers unavailable (${primaryStatus}): ${providerErrors.map((e) => `${e.name}:${e.code}`).join(' | ')}`
      );

      return res.status(primaryStatus).json({
        code: primaryCode,
        error:
          providerErrors[0]?.message ||
          'Image generation is temporarily unavailable. Please try again later.',
        providerErrors,
      });
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 6. Neural Text-to-Speech (via modular voiceService + Multi-Key Failover)
  app.get('/api/ai/tts-providers', async (_req, res) => {
    const snapshot = hasConfiguredGeminiKeys() ? await fetchVerifiedGeminiModels(false) : undefined;
    const providers = getTtsProvidersStatus(snapshot);
    res.json({
      providers,
      configuredCount: providers.filter((p) => p.configured).length,
      primaryModel: GEMINI_TTS_PRIMARY_MODEL,
      fallbackModel: GEMINI_TTS_FALLBACK_MODEL,
      modelsVerified: Boolean(snapshot?.ok),
    });
  });

  app.post('/api/ai/tts', async (req, res) => {
    try {
      const {
        text,
        language = 'roman-ur',
        voiceGender = 'male',
        voiceName,
      } = req.body as {
        text: string;
        voiceName?: string;
        language?: 'en' | 'ur' | 'roman-ur';
        voiceGender?: 'male' | 'female';
      };

      if (!text?.trim()) {
        return res.status(400).json({ unavailable: true, error: 'Text is required for voice playback.' });
      }

      const outcome = await synthesizeGeminiSpeech({ text, language, voiceGender, voiceName });
      if (outcome.ok) {
        return res.json(outcome);
      }
      return res.status(outcome.status).json({
        unavailable: true,
        providerUsed: null,
        code: outcome.code,
        reason: outcome.reason,
        error: outcome.reason,
        quotaErrors: outcome.quotaErrors,
        providerErrors: outcome.providerErrors,
      });
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      res.status(formatted.status || 500).json({
        unavailable: true,
        providerUsed: null,
        code: formatted.code || 'TTS_ERROR',
        reason: formatted.message,
        error: formatted.message,
        quotaErrors: [],
        providerErrors: [],
      });
    }
  });

  // 7. Audio Transcription via Gemini STT + Local VAD Silence Gate
  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType = 'audio/wav', language = 'roman-ur' } = req.body as {
        audioBase64: string;
        mimeType?: string;
        language?: 'en' | 'ur' | 'roman-ur';
      };
      if (!audioBase64) {
        return res.status(400).json({ error: 'Audio payload required.' });
      }

      const outcome = await transcribeGeminiAudio({ audioBase64, mimeType, language });
      if (outcome.ok) {
        return res.json(outcome);
      }
      return res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      res.status(formatted.status || 500).json({ error: formatted.message, code: formatted.code });
    }
  });

  // 8. Custom AI Provider Vault & Connection Test
  app.post('/api/custom-ai/encrypt-key', (req, res) => {
    try {
      const { apiKey } = req.body as { apiKey?: string };
      if (!apiKey || typeof apiKey !== 'string') {
        return res.status(400).json({ error: 'API key is required.' });
      }
      const encryptedApiKey = encryptSecret(apiKey.trim());
      const keyHint =
        apiKey.trim().length > 6
          ? `${apiKey.trim().slice(0, 3)}...${apiKey.trim().slice(-4)}`
          : '••••';
      res.json({ encryptedApiKey, keyHint });
    } catch {
      res.status(500).json({ error: 'Encryption failed.' });
    }
  });

  app.post('/api/custom-ai/test', async (req, res) => {
    try {
      const { baseUrl, modelId, apiKey, encryptedApiKey } = req.body as {
        baseUrl: string;
        modelId: string;
        apiKey?: string;
        encryptedApiKey?: string;
      };
      if (!baseUrl || !modelId) {
        return res.status(400).json({ error: 'Provider base URL and model ID are required.' });
      }
      const parsed = validateExternalUrl(baseUrl);
      const keyToUse = apiKey?.trim()
        ? apiKey.trim()
        : encryptedApiKey
          ? decryptSecret(encryptedApiKey)
          : '';

      const endpoint = parsed.toString().replace(/\/+$/, '') + '/chat/completions';
      const testRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(keyToUse ? { Authorization: `Bearer ${keyToUse}` } : {}),
        },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Respond with OK.' }],
          max_tokens: 10,
        }),
      });

      if (!testRes.ok) {
        return res.status(400).json({
          ok: false,
          error: `Provider returned status ${testRes.status}. Verify the URL, model ID, and credentials.`,
        });
      }
      res.json({ ok: true, message: `Connected to ${modelId}` });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: sanitizePublicError(err, 'Connection test failed.'),
      });
    }
  });

  // 9. WhatsApp Simple Trusted Number & Command Monitoring Gate (No OTP)
  app.post('/api/whatsapp/incoming-command', (req, res) => {
    const {
      senderNumber,
      messageText,
      trustedNumbers = [],
      monitoringEnabled = false,
    } = req.body as {
      senderNumber?: string;
      messageText?: string;
      trustedNumbers?: string[];
      monitoringEnabled?: boolean;
    };

    if (!monitoringEnabled) {
      return res.status(403).json({
        allowed: false,
        error: 'Command Monitoring is OFF. Turn ON Command Monitoring to allow WhatsApp commands.',
      });
    }

    const normalizedSender = normalizePhone(senderNumber || '');
    if (!normalizedSender || normalizedSender.length < 7) {
      return res.status(400).json({
        allowed: false,
        error: 'Enter a valid sender WhatsApp number.',
      });
    }

    const normalizedTrusted = (Array.isArray(trustedNumbers) ? trustedNumbers : [])
      .map((n) => normalizePhone(n))
      .filter(Boolean);

    if (!normalizedTrusted.includes(normalizedSender)) {
      return res.status(403).json({
        allowed: false,
        error: `Blocked: ${normalizedSender} is not in SENTEX Trusted Numbers.`,
      });
    }

    const cleanCmd = (messageText || '').trim();
    if (!cleanCmd) {
      return res.status(400).json({ allowed: false, error: 'Command message text is required.' });
    }

    res.json({
      allowed: true,
      senderNumber: normalizedSender,
      command: cleanCmd,
    });
  });

  // 9b. WhatsApp Cloud API Status & Meta Webhook Endpoints (Real External Integration)
  const whatsappInboxQueue: Array<{ id: string; from: string; text: string; receivedAt: string }> = [];

  app.get('/api/whatsapp/status', (_req, res) => {
    const cloudConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    res.json({
      cloudApiConfigured: cloudConfigured,
      verifyTokenConfigured: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
      pendingInboundCount: whatsappInboxQueue.length,
      reason: cloudConfigured
        ? 'Messaging integration active on server.'
        : 'Messaging integration credentials are not configured on the server.',
    });
  });

  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || '';
    if (mode === 'subscribe' && expectedToken && token === expectedToken) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ error: 'WhatsApp webhook verification failed or verify token not configured.' });
  });

  app.post('/api/whatsapp/webhook', (req, res) => {
    try {
      const entries = (req.body?.entry || []) as Array<{
        changes?: Array<{
          value?: {
            messages?: Array<{ id?: string; from?: string; type?: string; text?: { body?: string } }>;
          };
        }>;
      }>;
      for (const entry of entries) {
        for (const change of entry.changes || []) {
          for (const m of change.value?.messages || []) {
            if (m.from && m.text?.body) {
              whatsappInboxQueue.push({
                id: m.id || `wa_${Date.now()}`,
                from: normalizePhone(m.from),
                text: m.text.body,
                receivedAt: new Date().toISOString(),
              });
              if (whatsappInboxQueue.length > 50) whatsappInboxQueue.shift();
            }
          }
        }
      }
      res.sendStatus(200);
    } catch {
      res.sendStatus(400);
    }
  });

  // 10. Sandboxed Workspace File Manager & PC Control Engine
  app.get('/api/pc-agent/files', async (req, res) => {
    try {
      const subPath = String(req.query.path || '');
      const targetDir = resolveSafeWorkspacePath(subPath);
      const entries = await fs.readdir(targetDir, { withFileTypes: true });
      const items = await Promise.all(
        entries.map(async (entry) => {
          const full = path.join(targetDir, entry.name);
          const stat = await fs.stat(full);
          return {
            name: entry.name,
            path: path.relative(WORKSPACE_ROOT, full).replace(/\\/g, '/'),
            type: entry.isDirectory() ? 'folder' : 'file',
            size: stat.size,
            updatedAt: stat.mtime.toISOString(),
          };
        })
      );
      items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1));
      res.json({ currentPath: subPath, items });
    } catch {
      res.status(400).json({ error: 'Failed to list workspace directory.' });
    }
  });

  app.post('/api/pc-agent/file', async (req, res) => {
    try {
      const { action, targetPath, newPath, content, approved } = req.body as {
        action: 'read' | 'write' | 'mkdir' | 'rename' | 'move' | 'copy' | 'delete';
        targetPath: string;
        newPath?: string;
        content?: string;
        approved?: boolean;
      };
      const policy = evaluateBackendSecurityPolicy(action, {
        path: targetPath,
        newPath,
      });
      if (!policy.allowed) {
        return res.status(403).json({
          error: policy.reason,
          blocked: true,
        });
      }
      if (policy.requiresConfirmation && !approved) {
        return res.status(403).json({
          error: policy.reason,
          requiresConfirmation: true,
          category: policy.category,
        });
      }

      const resolved = resolveSafeWorkspacePath(targetPath);

      if (action === 'read') {
        const text = await fs.readFile(resolved, 'utf8');
        return res.json({ path: targetPath, content: text });
      }
      if (action === 'write') {
        await fs.mkdir(path.dirname(resolved), { recursive: true });
        await fs.writeFile(resolved, content ?? '', 'utf8');
        return res.json({ ok: true, path: targetPath });
      }
      if (action === 'mkdir') {
        await fs.mkdir(resolved, { recursive: true });
        return res.json({ ok: true, path: targetPath });
      }
      if (action === 'rename' || action === 'move') {
        if (!newPath) return res.status(400).json({ error: 'Destination path is required.' });
        const resolvedNew = resolveSafeWorkspacePath(newPath);
        await fs.mkdir(path.dirname(resolvedNew), { recursive: true });
        await fs.rename(resolved, resolvedNew);
        return res.json({ ok: true, path: newPath });
      }
      if (action === 'copy') {
        if (!newPath) return res.status(400).json({ error: 'Destination path is required.' });
        const resolvedNew = resolveSafeWorkspacePath(newPath);
        await fs.mkdir(path.dirname(resolvedNew), { recursive: true });
        await fs.cp(resolved, resolvedNew, { recursive: true });
        return res.json({ ok: true, path: newPath });
      }
      if (action === 'delete') {
        await fs.rm(resolved, { recursive: true, force: false });
        return res.json({ ok: true, deleted: targetPath });
      }
      res.status(400).json({ error: 'Unsupported workspace action.' });
    } catch (err) {
      res.status(400).json({ error: sanitizePublicError(err, 'Workspace file operation failed.') });
    }
  });

  // 10b. Verified URL Download into Workspace (Downloads or Pictures)
  app.post('/api/pc-agent/download', async (req, res) => {
    try {
      const { url, folder = 'Downloads', fileName } = (req.body || {}) as {
        url?: string;
        folder?: string;
        fileName?: string;
      };
      if (!url) return res.status(400).json({ error: 'Download URL is required.' });
      const parsed = validateExternalUrl(url);
      const allowedFolder = /^(Downloads|Pictures|Documents|Videos)$/i.test(folder)
        ? folder[0].toUpperCase() + folder.slice(1).toLowerCase()
        : 'Downloads';

      const upstream = await fetch(parsed.toString());
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `Download returned status ${upstream.status}.` });
      }
      const arr = await upstream.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length > 25 * 1024 * 1024) {
        return res.status(400).json({ error: 'File exceeds the 25 MB safety limit.' });
      }
      const mimeType = upstream.headers.get('content-type') || 'application/octet-stream';
      const fallbackName = path.basename(parsed.pathname) || `download_${Date.now()}.bin`;
      const cleanName = path
        .basename((fileName || fallbackName).trim() || `download_${Date.now()}.bin`)
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      const relativeTarget = `${allowedFolder}/${cleanName}`;
      const resolved = resolveSafeWorkspacePath(relativeTarget);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, buf);

      res.json({
        ok: true,
        path: relativeTarget,
        fileName: cleanName,
        sizeBytes: buf.length,
        mimeType,
        base64: buf.length <= 8 * 1024 * 1024 ? buf.toString('base64') : undefined,
      });
    } catch (err) {
      res.status(400).json({ error: sanitizePublicError(err, 'File download failed.') });
    }
  });

  // 10c. Save Generated or Imported Image Directly into Pictures Folder
  app.post('/api/pc-agent/save-picture', async (req, res) => {
    try {
      const { imageDataUrl, fileName } = (req.body || {}) as {
        imageDataUrl?: string;
        fileName?: string;
      };
      if (!imageDataUrl) {
        return res.status(400).json({ error: 'Image payload is required.' });
      }
      const mimeMatch = imageDataUrl.match(/^data:([^;]+);base64,/i);
      const mime = mimeMatch?.[1] || 'image/png';
      const ext = mime.includes('jpeg') ? '.jpg' : mime.includes('webp') ? '.webp' : '.png';
      const rawBase64 = imageDataUrl.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(rawBase64, 'base64');
      if (!buf.length || buf.length > 25 * 1024 * 1024) {
        return res.status(400).json({ error: 'Invalid image payload size.' });
      }
      const cleanStem = (fileName || `SENTEX_${Date.now()}`)
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 60);
      const finalName = `${cleanStem}${ext}`;
      const relativeTarget = `Pictures/${finalName}`;
      const resolved = resolveSafeWorkspacePath(relativeTarget);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, buf);
      res.json({ ok: true, path: relativeTarget, fileName: finalName, sizeBytes: buf.length });
    } catch (err) {
      res.status(500).json({ error: sanitizePublicError(err, 'Failed to save picture.') });
    }
  });

  // 10d. Execute Verified Code in Workspace/Code (Requires Explicit Approval)
  app.post('/api/pc-agent/run-code', async (req, res) => {
    try {
      const { language = 'javascript', code = '', fileName, approved = false } = (req.body || {}) as {
        language?: 'javascript' | 'python';
        code?: string;
        fileName?: string;
        approved?: boolean;
      };
      const policy = evaluateBackendSecurityPolicy('run_code', { language, fileName }, code);
      if (!policy.allowed) {
        return res.status(403).json({ error: policy.reason, blocked: true });
      }
      if (policy.requiresConfirmation && !approved) {
        return res.status(403).json({
          error: policy.reason,
          requiresConfirmation: true,
          category: policy.category,
        });
      }
      if (!code.trim()) {
        return res.status(400).json({ error: 'Code content is required.' });
      }

      const isPython = language === 'python';
      const ext = isPython ? '.py' : '.mjs';
      const cleanName = (fileName || `script_${Date.now()}${ext}`)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.[^.]+$/, '') + ext;
      const relativePath = `Code/${cleanName}`;
      const resolved = resolveSafeWorkspacePath(relativePath);
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(resolved, code, 'utf8');

      const bin = isPython ? 'python3' : process.execPath;
      const { stdout, stderr } = await execFileAsync(bin, [resolved], {
        cwd: path.dirname(resolved),
        timeout: 10000,
        maxBuffer: 256 * 1024,
      });
      res.json({
        ok: true,
        path: relativePath,
        returncode: 0,
        stdout: stdout || '',
        stderr: stderr || '',
      });
    } catch (err: unknown) {
      const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      res.status(200).json({
        ok: false,
        returncode: typeof e.code === 'number' ? e.code : 1,
        stdout: typeof e.stdout === 'string' ? e.stdout : '',
        stderr: sanitizePublicError(e.stderr || e.message, 'Code execution failed.'),
      });
    }
  });

  // 10e. Backend Security Policy Evaluation & Active Autonomous Task Persistence
  app.post('/api/pc-agent/policy-check', (req, res) => {
    const { action = '', params = {}, contextText = '' } = (req.body || {}) as {
      action?: string;
      params?: Record<string, unknown>;
      contextText?: string;
    };
    res.json(evaluateBackendSecurityPolicy(action, params, contextText));
  });

  app.get('/api/pc-agent/active-task', async (_req, res) => {
    const task = await loadActiveAutonomousTask();
    res.json({ task });
  });

  app.post('/api/pc-agent/active-task', async (req, res) => {
    const { task } = (req.body || {}) as { task: ActiveAutonomousTaskState | null };
    await saveActiveAutonomousTask(task || null);
    res.json({ ok: true });
  });

  // 10f. Autonomous Laptop Multi-Step Planner
  app.post('/api/pc-agent/autonomous-step', async (req, res) => {
    try {
      const {
        goal,
        history = [],
        screenshotBase64,
        desktopOnline = false,
        platform = os.platform(),
        language = 'en',
      } = (req.body || {}) as {
        goal?: string;
        history?: AutonomousStepHistoryItem[];
        screenshotBase64?: string;
        desktopOnline?: boolean;
        platform?: string;
        language?: 'en' | 'ur' | 'roman-ur';
      };

      if (!goal?.trim()) {
        return res.status(400).json({ error: 'Task goal is required.' });
      }
      const step = await planNextLaptopStep({
        goal: goal.trim(),
        history,
        screenshotBase64,
        desktopOnline,
        platform,
        language,
      });
      res.json(step);
    } catch (err) {
      res.status(503).json({
        error: sanitizePublicError(err, 'Autonomous planner could not determine the next step.'),
      });
    }
  });

  // 11. Integrated Desktop Runtime Status (Web Sandbox fallback when outside Electron Desktop)
  app.get('/api/pc-runtime/status', (_req, res) => {
    res.json({
      online: false,
      status: 'standby',
      mode: 'web-sandbox',
      platform: os.platform(),
      message:
        'Browser workspace active. Install or launch the SENTEX Desktop App for direct mouse, keyboard, and system window control.',
      checkedAt: new Date().toISOString(),
    });
  });

  // 12. Real Live Intelligence Feeds (Gold, Markets/FX/Crypto, Weather, News)
  app.get('/api/intel/live', async (req, res) => {
    try {
      const kind = String(req.query.kind || 'markets').toLowerCase();
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const timeframeRaw = String(req.query.timeframe || '7d');
      const timeframe =
        timeframeRaw === '24h' || timeframeRaw === '1m' ? timeframeRaw : '7d';
      const lat = req.query.lat ? Number(req.query.lat) : undefined;
      const lon = req.query.lon ? Number(req.query.lon) : undefined;
      const geminiKey = getPrimaryGeminiKey();

      if (kind === 'weather') {
        const result = await fetchLiveWeather(query, lat, lon);
        return res.json(result);
      }
      if (kind === 'news') {
        const result = await fetchLiveNews(query);
        return res.json(result);
      }
      if (kind === 'research') {
        const result = await fetchLiveWebResearch(query);
        return res.json(result);
      }
      if (kind === 'gold') {
        const result = await fetchLiveMarkets(geminiKey, 'gold', timeframe);
        return res.json(result);
      }
      const result = await fetchLiveMarkets(geminiKey, 'markets', timeframe);
      return res.json(result);
    } catch {
      res.status(500).json({
        status: 'unavailable',
        error: 'Unable to fetch live intelligence right now.',
      });
    }
  });

  // 13. Scrypt App Lock Credential Hashing & Verification
  app.post('/api/security/lock/hash', (req, res) => {
    try {
      const { pin } = (req.body || {}) as { pin?: string };
      if (!pin || typeof pin !== 'string' || pin.trim().length < 4 || pin.trim().length > 64) {
        return res.status(400).json({ error: 'PIN/password must be 4 to 64 characters.' });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const derived = crypto.scryptSync(pin.trim(), salt, 32).toString('hex');
      res.json({ hash: `${salt}:${derived}` });
    } catch {
      res.status(500).json({ error: 'Failed to secure lock credential.' });
    }
  });

  app.post('/api/security/lock/verify', (req, res) => {
    try {
      const { pin, storedHash } = (req.body || {}) as { pin?: string; storedHash?: string };
      if (!pin || !storedHash || !storedHash.includes(':')) {
        return res.status(400).json({ valid: false });
      }
      const [salt, expectedHex] = storedHash.split(':');
      const derived = crypto.scryptSync(pin.trim(), salt, 32);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expectedBuf.length) {
        return res.json({ valid: false });
      }
      const valid = crypto.timingSafeEqual(derived, expectedBuf);
      res.json({ valid });
    } catch {
      res.status(400).json({ valid: false });
    }
  });

  // 14. Authorized Background Audio Asset Status Check (Zero Synthetic Audio)
  app.get('/api/audio/theme-status', async (_req, res) => {
    try {
      const audioEntries = await fs.readdir(PUBLIC_AUDIO_DIR, { withFileTypes: true }).catch(() => []);
      const customMatch = audioEntries.find(
        (e) => e.isFile() && /\.(mp3|wav|ogg|m4a)$/i.test(e.name)
      );
      if (customMatch) {
        return res.json({
          available: true,
          assetUrl: `/assets/audio/${encodeURIComponent(customMatch.name)}`,
          fileName: customMatch.name,
        });
      }

      const studioEntries = await fs
        .readdir(PUBLIC_AISTUDIO_AUDIO_DIR, { withFileTypes: true })
        .catch(() => []);
      const preferredMatch =
        studioEntries.find((e) => e.isFile() && e.name === DEFAULT_AUTHORIZED_TRACK_FILE) ||
        studioEntries.find((e) => e.isFile() && /\.(mp3|wav|ogg|m4a)$/i.test(e.name));
      if (preferredMatch) {
        return res.json({
          available: true,
          assetUrl: `/assets/aistudio/${encodeURIComponent(preferredMatch.name)}`,
          fileName: preferredMatch.name,
        });
      }

      return res.json({
        available: false,
        assetUrl: null,
        referenceUrl: 'https://youtube.com/shorts/kbM0eMDlxbQ',
      });
    } catch {
      res.json({ available: false, assetUrl: null });
    }
  });

  // 15. SENTEX Visual Hub Persistent Media Storage (Workspace Gallery)
  const GALLERY_DIR = path.join(WORKSPACE_ROOT, 'Gallery');
  const VISUAL_HUB_INDEX_PATH = path.join(RUNTIME_STATE_DIR, 'visual_hub_index.json');
  const ALLOWED_MEDIA_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm', '.mov']);

  interface StoredMediaMeta {
    id: string;
    name: string;
    fileName: string;
    type: 'image' | 'video' | 'ai_generated' | 'upload';
    mimeType: string;
    sizeBytes: number;
    createdAt: number;
    favorite: boolean;
    tags: string[];
    description?: string;
    isStudioSample?: boolean;
  }

  async function readVisualHubIndex(): Promise<StoredMediaMeta[]> {
    try {
      const raw = await fs.readFile(VISUAL_HUB_INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function writeVisualHubIndex(items: StoredMediaMeta[]): Promise<void> {
    await fs.mkdir(RUNTIME_STATE_DIR, { recursive: true });
    await fs.writeFile(VISUAL_HUB_INDEX_PATH, JSON.stringify(items, null, 2), 'utf8');
  }

  function inferMimeFromName(name: string): string {
    const ext = path.extname(name).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.gif') return 'image/gif';
    if (ext === '.mp4') return 'video/mp4';
    if (ext === '.webm') return 'video/webm';
    if (ext === '.mov') return 'video/quicktime';
    return 'application/octet-stream';
  }

  app.get('/api/visual-hub/media', async (_req, res) => {
    try {
      await fs.mkdir(GALLERY_DIR, { recursive: true });
      const diskFiles = await fs.readdir(GALLERY_DIR, { withFileTypes: true }).catch(() => []);
      const existingIndex = await readVisualHubIndex();
      const byFileName = new Map(existingIndex.map((m) => [m.fileName, m]));
      const validItems: StoredMediaMeta[] = [];
      let changed = false;

      for (const entry of diskFiles) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_MEDIA_EXTS.has(ext)) continue;
        const fullPath = path.join(GALLERY_DIR, entry.name);
        const st = await fs.stat(fullPath).catch(() => null);
        if (!st) continue;
        const existing = byFileName.get(entry.name);
        if (existing) {
          validItems.push(existing);
        } else {
          const mimeType = inferMimeFromName(entry.name);
          const isVideo = mimeType.startsWith('video/');
          const created: StoredMediaMeta = {
            id: `vh_${st.mtimeMs.toFixed(0)}_${crypto.createHash('md5').update(entry.name).digest('hex').slice(0, 6)}`,
            name: entry.name,
            fileName: entry.name,
            type: isVideo ? 'video' : 'upload',
            mimeType,
            sizeBytes: st.size,
            createdAt: st.mtimeMs,
            favorite: false,
            tags: [isVideo ? 'Video' : 'Workspace', ext.replace('.', '').toUpperCase()],
            description: `Stored in SENTEX Gallery (${entry.name})`,
          };
          validItems.push(created);
          changed = true;
        }
      }

      if (changed || validItems.length !== existingIndex.length) {
        await writeVisualHubIndex(validItems);
      }

      const responseItems = validItems
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((m) => ({
          ...m,
          url: `/api/visual-hub/file/${encodeURIComponent(m.fileName)}`,
        }));

      res.json({ items: responseItems });
    } catch (err) {
      res.status(500).json({ error: sanitizePublicError(err, 'Failed to load Visual Hub media.') });
    }
  });

  app.get('/api/visual-hub/file/:fileName', async (req, res) => {
    try {
      const safeBase = path.basename(String(req.params.fileName || ''));
      if (!safeBase) return res.status(400).send('Invalid file name');
      const resolved = path.resolve(GALLERY_DIR, safeBase);
      if (!resolved.startsWith(GALLERY_DIR + path.sep)) {
        return res.status(403).send('Access denied');
      }
      if (!fsSync.existsSync(resolved)) {
        return res.status(404).send('Media not found');
      }
      res.setHeader('Content-Type', inferMimeFromName(safeBase));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(resolved);
    } catch {
      res.status(404).send('Media not found');
    }
  });

  app.post('/api/visual-hub/upload', async (req, res) => {
    try {
      const { files = [] } = (req.body || {}) as {
        files?: Array<{
          name: string;
          mimeType: string;
          dataBase64: string;
          type?: 'image' | 'video' | 'ai_generated' | 'upload';
          tags?: string[];
          description?: string;
        }>;
      };
      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'At least one media file is required.' });
      }

      await fs.mkdir(GALLERY_DIR, { recursive: true });
      const index = await readVisualHubIndex();
      const savedItems: Array<StoredMediaMeta & { url: string }> = [];

      for (const f of files) {
        const cleanOrig = path.basename(f.name || `media_${Date.now()}.png`).replace(/[^a-zA-Z0-9._-]/g, '_');
        let ext = path.extname(cleanOrig).toLowerCase();
        if (!ext || !ALLOWED_MEDIA_EXTS.has(ext)) {
          if (f.mimeType?.includes('jpeg')) ext = '.jpg';
          else if (f.mimeType?.includes('png')) ext = '.png';
          else if (f.mimeType?.includes('webp')) ext = '.webp';
          else if (f.mimeType?.includes('gif')) ext = '.gif';
          else if (f.mimeType?.includes('mp4')) ext = '.mp4';
          else if (f.mimeType?.includes('webm')) ext = '.webm';
          else if (f.mimeType?.includes('quicktime')) ext = '.mov';
          else {
            return res.status(400).json({ error: `Unsupported media format for ${cleanOrig}. Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV.` });
          }
        }

        const base64Clean = (f.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
        if (!base64Clean) {
          return res.status(400).json({ error: `Empty file payload for ${cleanOrig}.` });
        }
        const buf = Buffer.from(base64Clean, 'base64');
        if (buf.length > 25 * 1024 * 1024) {
          return res.status(400).json({ error: `File ${cleanOrig} exceeds 25 MB limit.` });
        }

        const stem = path.basename(cleanOrig, path.extname(cleanOrig)).slice(0, 48) || 'media';
        const uniqueFileName = `${stem}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}${ext}`;
        const destPath = path.join(GALLERY_DIR, uniqueFileName);
        await fs.writeFile(destPath, buf);

        const mimeType = f.mimeType || inferMimeFromName(uniqueFileName);
        const isVideo = mimeType.startsWith('video/');
        const itemType: StoredMediaMeta['type'] =
          f.type || (isVideo ? 'video' : 'upload');

        const meta: StoredMediaMeta = {
          id: `vh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          name: cleanOrig,
          fileName: uniqueFileName,
          type: itemType,
          mimeType,
          sizeBytes: buf.length,
          createdAt: Date.now(),
          favorite: itemType === 'ai_generated',
          tags: f.tags || [isVideo ? 'Video' : itemType === 'ai_generated' ? 'AI Generated' : 'Uploaded', ext.replace('.', '').toUpperCase()],
          description: f.description || `Stored in SENTEX Gallery (${Math.max(1, Math.round(buf.length / 1024))} KB)`,
        };

        index.unshift(meta);
        savedItems.push({
          ...meta,
          url: `/api/visual-hub/file/${encodeURIComponent(uniqueFileName)}`,
        });
      }

      await writeVisualHubIndex(index);
      res.json({ items: savedItems });
    } catch (err) {
      res.status(500).json({ error: sanitizePublicError(err, 'Failed to store uploaded media.') });
    }
  });

  app.patch('/api/visual-hub/media/:id', async (req, res) => {
    try {
      const targetId = String(req.params.id || '');
      const { favorite, name, description } = (req.body || {}) as {
        favorite?: boolean;
        name?: string;
        description?: string;
      };
      const index = await readVisualHubIndex();
      let updated: StoredMediaMeta | null = null;
      const next = index.map((m) => {
        if (m.id !== targetId) return m;
        updated = {
          ...m,
          ...(typeof favorite === 'boolean' ? { favorite } : {}),
          ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 120) } : {}),
          ...(typeof description === 'string' ? { description: description.slice(0, 500) } : {}),
        };
        return updated;
      });
      if (!updated) {
        return res.status(404).json({ error: 'Media item not found.' });
      }
      await writeVisualHubIndex(next);
      res.json({
        item: {
          ...(updated as StoredMediaMeta),
          url: `/api/visual-hub/file/${encodeURIComponent((updated as StoredMediaMeta).fileName)}`,
        },
      });
    } catch (err) {
      res.status(500).json({ error: sanitizePublicError(err, 'Failed to update media item.') });
    }
  });

  app.delete('/api/visual-hub/media', async (req, res) => {
    try {
      const { ids = [] } = (req.body || {}) as { ids?: string[] };
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ error: 'No media IDs provided.' });
      }
      const idSet = new Set(ids);
      const index = await readVisualHubIndex();
      const remaining: StoredMediaMeta[] = [];

      for (const item of index) {
        if (idSet.has(item.id)) {
          const target = path.resolve(GALLERY_DIR, path.basename(item.fileName));
          if (target.startsWith(GALLERY_DIR + path.sep)) {
            await fs.rm(target, { force: true }).catch(() => {});
          }
        } else {
          remaining.push(item);
        }
      }

      await writeVisualHubIndex(remaining);
      res.json({ ok: true, deletedCount: index.length - remaining.length });
    } catch (err) {
      res.status(500).json({ error: sanitizePublicError(err, 'Failed to delete media items.') });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    if (!process.env.DISABLE_HMR) {
      process.env.DISABLE_HMR = 'true';
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });

    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SENTEX AI Command Center running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SENTEX server:', err);
  process.exit(1);
});
