import {
  executeWithKeyFailover,
  extractErrorText,
  formatPublicGeminiError,
  hasConfiguredGeminiKeys,
  isStrictAuthError,
  type VerifiedGeminiModelsSnapshot,
} from './geminiPool';

export const GEMINI_TTS_PRIMARY_MODEL = 'gemini-3.8-flash-tts';
export const GEMINI_TTS_FALLBACK_MODEL = 'gemini-3.8-flash-lite-tts';
const GEMINI_TTS_MALE_VOICES = new Set(['Charon', 'Fenrir', 'Puck']);
const GEMINI_TTS_FEMALE_VOICES = new Set(['Kore', 'Zephyr']);
const GEMINI_TTS_ALL_VOICES = new Set(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']);

export interface TtsQuotaErrorInfo {
  provider: 'gemini';
  providerName: string;
  model: string;
  status: number;
  code: string;
  message: string;
  exhaustedAt: string;
}

const ttsCooldownByModel = new Map<string, { until: number; info: TtsQuotaErrorInfo }>();

export function resolveGeminiVoiceName(voiceGender: 'male' | 'female', requestedVoice?: string): string {
  const clean = (requestedVoice || '').trim();
  const capitalized = clean ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : '';
  if (voiceGender === 'female') {
    return GEMINI_TTS_FEMALE_VOICES.has(capitalized) ? capitalized : 'Kore';
  }
  if (GEMINI_TTS_MALE_VOICES.has(capitalized)) {
    return capitalized;
  }
  if (GEMINI_TTS_ALL_VOICES.has(capitalized) && !GEMINI_TTS_FEMALE_VOICES.has(capitalized)) {
    return capitalized;
  }
  return 'Charon';
}

export function wrapRawPcm16MonoAsWav(
  pcmBuf: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Buffer {
  const dataLength = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  header.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(dataLength, 40);
  return Buffer.concat([header, pcmBuf]);
}

export function parseSampleRateFromMime(mimeType: string): number {
  const match = mimeType.match(/rate=(\d+)/i);
  if (match && match[1]) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

export function isSilentWavPayload(rawAudioBuf: Buffer, mimeType: string): boolean {
  const cleanMime = (mimeType || 'audio/wav').split(';')[0].trim().toLowerCase() || 'audio/wav';
  if (
    cleanMime === 'audio/wav' &&
    rawAudioBuf.length > 44 &&
    rawAudioBuf.subarray(0, 4).toString('ascii') === 'RIFF'
  ) {
    const sampleBytes = rawAudioBuf.length - 44;
    const sampleCount = Math.floor(sampleBytes / 2);
    if (sampleCount > 0) {
      let sumSq = 0;
      let peak = 0;
      for (let i = 44; i + 1 < rawAudioBuf.length; i += 2) {
        const sample = rawAudioBuf.readInt16LE(i) / 32768;
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / sampleCount);
      return peak < 0.0015 && rms < 0.0003;
    }
  }
  return false;
}

export function getTtsProvidersStatus(snapshot?: VerifiedGeminiModelsSnapshot) {
  const geminiConfigured = hasConfiguredGeminiKeys();
  const primaryCooldown = ttsCooldownByModel.get(`gemini:${GEMINI_TTS_PRIMARY_MODEL}`);
  const fallbackCooldown = ttsCooldownByModel.get(`gemini:${GEMINI_TTS_FALLBACK_MODEL}`);
  return [
    {
      id: 'gemini' as const,
      name: 'Gemini Voice',
      configured: geminiConfigured,
      primaryModel: GEMINI_TTS_PRIMARY_MODEL,
      fallbackModel: GEMINI_TTS_FALLBACK_MODEL,
      primaryVerified: snapshot ? snapshot.ttsPrimaryListed : false,
      fallbackVerified: snapshot ? snapshot.ttsFallbackListed : false,
      supportsUrdu: true,
      supportsMaleFemale: true,
      quotaExhausted: Boolean(
        primaryCooldown &&
          Date.now() < primaryCooldown.until &&
          fallbackCooldown &&
          Date.now() < fallbackCooldown.until
      ),
      primaryQuotaExhausted: Boolean(primaryCooldown && Date.now() < primaryCooldown.until),
      fallbackQuotaExhausted: Boolean(fallbackCooldown && Date.now() < fallbackCooldown.until),
      lastError: fallbackCooldown?.info || primaryCooldown?.info || null,
    },
  ];
}

export function getTtsCooldownSnapshot(modelId: string) {
  const entry = ttsCooldownByModel.get(`gemini:${modelId}`);
  return {
    quotaExhausted: Boolean(entry && Date.now() < entry.until),
    lastError: entry?.info?.message || null,
  };
}

export async function synthesizeGeminiSpeech(params: {
  text: string;
  language?: 'en' | 'ur' | 'roman-ur';
  voiceGender?: 'male' | 'female';
  voiceName?: string;
}): Promise<
  | {
      ok: true;
      audioDataUrl: string;
      audioChunks: string[];
      mimeType: string;
      audioBytes: number;
      language: 'en' | 'ur' | 'roman-ur';
      voiceGender: 'male' | 'female';
      voiceName: string;
      providerUsed: 'gemini';
      providerName: string;
      modelUsed: string;
      fallbackUsed: boolean;
      quotaErrors: TtsQuotaErrorInfo[];
    }
  | {
      ok: false;
      status: number;
      code: string;
      reason: string;
      quotaErrors: TtsQuotaErrorInfo[];
      providerErrors: TtsQuotaErrorInfo[];
    }
> {
  const language = params.language || 'roman-ur';
  const voiceGender = params.voiceGender || 'male';

  const cleaned = params.text
    .replace(/\[\[[^\]]+\]\]/g, '')
    .replace(/[*_~`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);

  if (!cleaned) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_TEXT',
      reason: 'Speech text is empty.',
      quotaErrors: [],
      providerErrors: [],
    };
  }

  if (!hasConfiguredGeminiKeys()) {
    return {
      ok: false,
      status: 503,
      code: 'NOT_CONFIGURED',
      reason: 'Neural voice service is not configured; using device speech instead.',
      quotaErrors: [],
      providerErrors: [],
    };
  }

  const chosenVoice = resolveGeminiVoiceName(voiceGender, params.voiceName);
  const hasUrduScript = /[\u0600-\u06FF]/.test(cleaned);
  const langStyle =
    hasUrduScript || language === 'ur' || language === 'roman-ur'
      ? 'Speak warmly and smoothly with natural Urdu pronunciation, realistic pauses, and expressive conversational cadence.'
      : 'Speak warmly, expressively, and clearly in natural conversational English with smooth pacing and realistic pauses.';
  const stylePrompt =
    voiceGender === 'female'
      ? `Warm, articulate, expressive natural female voice. ${langStyle}`
      : `Calm, confident, warm natural male voice. ${langStyle}`;

  const quotaErrors: TtsQuotaErrorInfo[] = [];
  const allAttemptErrors: TtsQuotaErrorInfo[] = [];
  const candidateModels = [GEMINI_TTS_PRIMARY_MODEL, GEMINI_TTS_FALLBACK_MODEL];

  for (let idx = 0; idx < candidateModels.length; idx++) {
    const ttsModel = candidateModels[idx];
    const cooldownEntry = ttsCooldownByModel.get(`gemini:${ttsModel}`);
    if (cooldownEntry && Date.now() < cooldownEntry.until) {
      quotaErrors.push(cooldownEntry.info);
      allAttemptErrors.push(cooldownEntry.info);
      continue;
    }

    const startedAt = Date.now();
    try {
      const { result: ttsResponse } = await executeWithKeyFailover(
        async (slot) => {
          const runTts = async (includeMetadata: boolean) => {
            const partPayload: Record<string, unknown> = includeMetadata
              ? { text: cleaned, speechMetadata: { style: stylePrompt } }
              : { text: cleaned };

            return await slot.v1BetaClient.models.generateContent({
              model: ttsModel,
              contents: [{ role: 'user', parts: [partPayload] }],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: chosenVoice },
                  },
                },
              },
            });
          };

          try {
            return await runTts(true);
          } catch (metaErr) {
            const rawMetaMsg = extractErrorText(metaErr);
            if (
              rawMetaMsg.includes('INVALID_ARGUMENT') ||
              rawMetaMsg.includes('speechMetadata') ||
              rawMetaMsg.includes('400')
            ) {
              return await runTts(false);
            }
            throw metaErr;
          }
        },
        { timeoutMs: 8000, label: ttsModel }
      );

      const responseParts = ttsResponse.candidates?.[0]?.content?.parts || [];
      const audioPart = responseParts.find((p) => Boolean(p?.inlineData?.data));
      const rawB64 = audioPart?.inlineData?.data || '';
      const rawMime = (audioPart?.inlineData?.mimeType || 'audio/wav').toLowerCase();

      if (!rawB64) {
        throw new Error('Voice synthesizer returned no audio bytes.');
      }

      const decodedBuf = Buffer.from(rawB64, 'base64');
      if (decodedBuf.length < 64) {
        throw new Error('Voice synthesizer returned empty audio.');
      }

      const isRiffWav =
        decodedBuf.length >= 12 &&
        decodedBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        decodedBuf.subarray(8, 12).toString('ascii') === 'WAVE';

      let finalBuf: Buffer = decodedBuf;
      let finalMime = rawMime;

      if (isRiffWav) {
        finalMime = 'audio/wav';
      } else if (
        rawMime.includes('l16') ||
        rawMime.includes('pcm') ||
        (!rawMime.includes('mpeg') &&
          !rawMime.includes('mp3') &&
          !rawMime.includes('ogg') &&
          !rawMime.includes('webm'))
      ) {
        const sampleRate = parseSampleRateFromMime(rawMime);
        finalBuf = wrapRawPcm16MonoAsWav(decodedBuf, sampleRate, 1, 16);
        finalMime = 'audio/wav';
      }

      const dataUrl = `data:${finalMime};base64,${finalBuf.toString('base64')}`;
      ttsCooldownByModel.delete(`gemini:${ttsModel}`);

      console.info(
        `[SENTEX TTS] OK voice=${chosenVoice}(${voiceGender}) mime=${finalMime} bytes=${finalBuf.length} fallback=${idx > 0} ms=${Date.now() - startedAt}`
      );

      return {
        ok: true,
        audioDataUrl: dataUrl,
        audioChunks: [dataUrl],
        mimeType: finalMime,
        audioBytes: finalBuf.length,
        language,
        voiceGender,
        voiceName: chosenVoice,
        providerUsed: 'gemini',
        providerName: 'SENTEX Neural Voice',
        modelUsed: ttsModel,
        fallbackUsed: idx > 0,
        quotaErrors,
      };
    } catch (err) {
      const formatted = formatPublicGeminiError(err);
      console.info(
        `[SENTEX TTS] model=${ttsModel} voice=${chosenVoice} failed (${formatted.status} ${formatted.code || ''}) in ${Date.now() - startedAt}ms`
      );
      const info: TtsQuotaErrorInfo = {
        provider: 'gemini',
        providerName: 'SENTEX Neural Voice',
        model: ttsModel,
        status: formatted.status,
        code: formatted.code || 'TTS_UNAVAILABLE',
        message: formatted.message,
        exhaustedAt: new Date().toISOString(),
      };
      allAttemptErrors.push(info);
      if (formatted.status === 429 || formatted.code === 'RESOURCE_EXHAUSTED') {
        quotaErrors.push(info);
        ttsCooldownByModel.set(`gemini:${ttsModel}`, {
          until: Date.now() + 60_000,
          info,
        });
      }
      if (formatted.status === 403 && isStrictAuthError(err)) {
        break;
      }
    }
  }

  const primaryErr = quotaErrors[0] || allAttemptErrors[0];
  return {
    ok: false,
    status: primaryErr?.status || 503,
    code: primaryErr?.code || 'TTS_UNAVAILABLE',
    reason: primaryErr?.message || 'Neural voice is unavailable right now; using device speech.',
    quotaErrors,
    providerErrors: allAttemptErrors,
  };
}

export async function transcribeGeminiAudio(params: {
  audioBase64: string;
  mimeType?: string;
  language?: 'en' | 'ur' | 'roman-ur';
}): Promise<
  | { ok: true; transcript: string; modelUsed: string; providerUsed: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanMime = (params.mimeType || 'audio/wav').split(';')[0].trim().toLowerCase() || 'audio/wav';
  const rawAudioBuf = Buffer.from(params.audioBase64, 'base64');

  if (isSilentWavPayload(rawAudioBuf, cleanMime)) {
    return {
      ok: true,
      transcript: '',
      modelUsed: 'vad-silence-skip',
      providerUsed: 'local-vad',
    };
  }

  if (!hasConfiguredGeminiKeys()) {
    return {
      ok: false,
      status: 503,
      code: 'NOT_CONFIGURED',
      error: 'Cloud speech recognition is not configured yet.',
    };
  }

  const langInstruction =
    params.language === 'en'
      ? 'Transcribe the exact spoken English words verbatim.'
      : params.language === 'ur'
        ? 'Transcribe the exact spoken words verbatim in Urdu script (اردو) or English if spoken in English.'
        : 'Transcribe the exact spoken words verbatim in whatever language was spoken (English, Urdu, Roman Urdu, Hindi, Punjabi). If Urdu is spoken, transcribe accurately.';

  const candidates = ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  let lastErr: unknown = null;

  for (const candidateModel of candidates) {
    try {
      const { result: response } = await executeWithKeyFailover(
        async (slot) =>
          await slot.v1Client.models.generateContent({
            model: candidateModel,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: cleanMime, data: params.audioBase64 } },
                  {
                    text: `${langInstruction} Only transcribe real intelligible human speech. If there is only silence, static, a tone/beep, or background noise, return strictly an empty string. Never output timestamps like 00:00 or descriptions in brackets. Return ONLY the exact spoken words with no quotes or labels.`,
                  },
                ],
              },
            ],
          }),
        { timeoutMs: 8000, label: candidateModel }
      );

      const rawTranscript = (response.text || '').trim();
      const isNoiseArtifact =
        !rawTranscript ||
        /^(\d{1,2}:\d{2}(:\d{2})?|\[[^\]]+\]|<[^>]+>|\([^)]+\)|\.+|""|''|silence|noise|inaudible|no speech)$/i.test(
          rawTranscript
        );
      return {
        ok: true,
        transcript: isNoiseArtifact ? '' : rawTranscript,
        modelUsed: candidateModel,
        providerUsed: 'gemini',
      };
    } catch (err) {
      lastErr = err;
      const formatted = formatPublicGeminiError(err);
      if (formatted.status === 403 && isStrictAuthError(err)) {
        return { ok: false, status: formatted.status, code: formatted.code || 'PERMISSION_DENIED', error: formatted.message };
      }
    }
  }

  const formatted = formatPublicGeminiError(lastErr);
  return {
    ok: false,
    status: formatted.status || 502,
    code: formatted.code || 'TRANSCRIPTION_ERROR',
    error: formatted.message,
  };
}
