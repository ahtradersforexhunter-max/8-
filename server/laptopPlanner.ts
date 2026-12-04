import fs from 'fs/promises';
import path from 'path';
import { formatPublicGeminiError, runWithModelAndKeyFailover } from './geminiPool';
import { RUNTIME_STATE_DIR, evaluateBackendSecurityPolicy } from './securityVault';

export interface AutonomousStepHistoryItem {
  stepNumber: number;
  action: string;
  params: Record<string, unknown>;
  status: 'executed' | 'failed' | 'blocked' | 'rejected';
  detail: string;
  timestamp: string;
}

export interface ActiveAutonomousTaskState {
  id: string;
  goal: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'stopped' | 'failed';
  planSteps: string[];
  currentStepIndex: number;
  history: AutonomousStepHistoryItem[];
  summary?: string;
  updatedAt: string;
}

export interface PlannedLaptopStep {
  done: boolean;
  progressPercent: number;
  planSteps: string[];
  stepDescription: string;
  action: string;
  params: Record<string, unknown>;
  requiresConfirmation: boolean;
  confirmationReason: string;
  blocked: boolean;
  blockReason?: string;
  finalSummary: string;
}

const ACTIVE_TASK_FILE = path.join(RUNTIME_STATE_DIR, 'active_laptop_task.json');

export async function loadActiveAutonomousTask(): Promise<ActiveAutonomousTaskState | null> {
  try {
    const raw = await fs.readFile(ACTIVE_TASK_FILE, 'utf8');
    return JSON.parse(raw) as ActiveAutonomousTaskState;
  } catch {
    return null;
  }
}

export async function saveActiveAutonomousTask(task: ActiveAutonomousTaskState | null): Promise<void> {
  try {
    await fs.mkdir(RUNTIME_STATE_DIR, { recursive: true });
    if (!task) {
      await fs.rm(ACTIVE_TASK_FILE, { force: true });
      return;
    }
    await fs.writeFile(ACTIVE_TASK_FILE, JSON.stringify(task, null, 2), 'utf8');
  } catch {
    // non-fatal task persistence error
  }
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function planNextLaptopStep(input: {
  goal: string;
  history: AutonomousStepHistoryItem[];
  screenshotBase64?: string;
  desktopOnline: boolean;
  platform: string;
  language?: 'en' | 'ur' | 'roman-ur';
}): Promise<PlannedLaptopStep> {
  const { goal, history, screenshotBase64, desktopOnline, platform, language = 'en' } = input;

  // Backend pre-check on the goal itself (e.g. credential dumping or catastrophic commands)
  const goalPolicy = evaluateBackendSecurityPolicy('autonomous_goal', {}, goal);
  if (!goalPolicy.allowed) {
    return {
      done: true,
      progressPercent: 100,
      planSteps: [],
      stepDescription: 'Blocked by SENTEX security policy.',
      action: 'none',
      params: {},
      requiresConfirmation: false,
      confirmationReason: goalPolicy.reason,
      blocked: true,
      blockReason: goalPolicy.reason,
      finalSummary: goalPolicy.reason,
    };
  }

  const historySummary =
    history.length === 0
      ? 'No steps executed yet.'
      : history
          .map(
            (h) =>
              `Step ${h.stepNumber}: action="${h.action}" params=${JSON.stringify(h.params)} status=${h.status} result="${h.detail}"`
          )
          .join('\n');

  const prompt = `You are the SENTEX AI Autonomous Laptop Control Planner.
Goal: "${goal}"
Environment:
- Host OS: ${platform}
- Native Desktop Runtime Connected: ${desktopOnline ? 'YES (full Windows mouse, keyboard, app, screen, Pictures/Videos/Documents/Downloads access active)' : 'NO (running in web workspace preview — only workspace Documents/Pictures/Videos/Gallery, internet search, web URLs, file downloads, and AI image generation work; NEVER pretend native Windows mouse/keyboard/system apps ran when Native Desktop Runtime is NO)'}
- Response language: ${language}

Steps already taken:
${historySummary}

Available actions:
1. "screenshot" -> {} (capture screen to inspect what is visible)
2. "open_url" -> {"url": "https://..."}
3. "search_web" -> {"query": "..."}
4. "open_app" -> {"name": "chrome|edge|notepad|calc|vscode|explorer|wt|powershell|paint|word|excel|photos|settings"}
5. "close_app" -> {"name": "..."}
6. "mouse_move" -> {"x": 500, "y": 400}
7. "mouse_click" -> {"button": "left|right", "x": 500, "y": 400, "double": false}
8. "mouse_scroll" -> {"delta": -300}
9. "key_type" -> {"text": "..."}
10. "hotkey" -> {"keys": "ctrl+s"}
11. "mkdir" -> {"path": "Pictures/MyFolder or Documents/... or Desktop/..."}
12. "write_file" -> {"path": "Documents/...", "content": "..."}
13. "read_file" -> {"path": "Documents/..."}
14. "move_path" -> {"source": "...", "destination": "..."}
15. "copy_path" -> {"source": "...", "destination": "..."}
16. "list_dir" -> {"path": "Pictures|Videos|Documents|Downloads|Desktop"}
17. "organize_desktop" -> {"path": "Desktop|Downloads|Documents"}
18. "download_file" -> {"url": "https://...", "folder": "Downloads|Pictures", "fileName": "..."}
19. "generate_image_to_pictures" -> {"prompt": "detailed English image prompt", "fileName": "image_name.png"}
20. "run_code" -> {"language": "javascript|python", "code": "...", "fileName": "script.js"}
21. "run_shell" -> {"command": "..."} (requires approval)
22. "delete_path" -> {"path": "..."} (requires approval)
23. "done" -> {} (only when goal is genuinely completed or blocked by missing desktop runtime)

Rules:
- Execute ONE concrete next action per step, verify results from history/screenshot, and do not repeat failing actions unnecessarily.
- NEVER pretend an action succeeded if Desktop Runtime is NO for native-only actions; instead explain honestly why the step cannot run without Desktop Runtime and set done: true.
- Output STRICT JSON ONLY (no markdown fences):
{
  "done": boolean,
  "progressPercent": number (0-100),
  "planSteps": string[] (2-6 concise steps),
  "stepDescription": string,
  "action": string,
  "params": object,
  "requiresConfirmation": boolean,
  "confirmationReason": string,
  "finalSummary": string
}`;

  const parts: Array<Record<string, unknown>> = [];
  if (screenshotBase64) {
    parts.push({
      inlineData: {
        data: screenshotBase64.replace(/^data:[^;]+;base64,/, ''),
        mimeType: 'image/png',
      },
    });
  }
  parts.push({ text: prompt });

  try {
    const { result } = await runWithModelAndKeyFailover(
      screenshotBase64 ? 'gemini-4-neon' : 'gemini-4-hydrogen',
      async (candidateModel, slot) =>
        await slot.v1Client.models.generateContent({
          model: candidateModel,
          contents: [{ role: 'user', parts }],
        }),
      screenshotBase64
        ? ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
        : ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
      9000
    );

    const parsed = extractFirstJsonObject(result.text || '');
    if (!parsed) {
      return {
        done: true,
        progressPercent: 100,
        planSteps: ['Analyze goal'],
        stepDescription: 'Completed planning review.',
        action: 'done',
        params: {},
        requiresConfirmation: false,
        confirmationReason: '',
        blocked: false,
        finalSummary: result.text || 'Could not structure an autonomous plan for this goal.',
      };
    }

    const action = String(parsed.action || 'done').trim();
    const params =
      parsed.params && typeof parsed.params === 'object'
        ? (parsed.params as Record<string, unknown>)
        : {};

    // Strict backend security policy enforcement
    const policy = evaluateBackendSecurityPolicy(action, params, goal);
    if (!policy.allowed) {
      return {
        done: true,
        progressPercent: 100,
        planSteps: Array.isArray(parsed.planSteps) ? parsed.planSteps.map(String) : [],
        stepDescription: String(parsed.stepDescription || 'Security policy block'),
        action: 'done',
        params: {},
        requiresConfirmation: false,
        confirmationReason: policy.reason,
        blocked: true,
        blockReason: policy.reason,
        finalSummary: policy.reason,
      };
    }

    return {
      done: Boolean(parsed.done) || action === 'done',
      progressPercent: Math.min(100, Math.max(5, Number(parsed.progressPercent || 25))),
      planSteps: Array.isArray(parsed.planSteps) ? parsed.planSteps.map(String).slice(0, 6) : [],
      stepDescription: String(parsed.stepDescription || action),
      action,
      params,
      requiresConfirmation: Boolean(parsed.requiresConfirmation) || policy.requiresConfirmation,
      confirmationReason: policy.requiresConfirmation
        ? policy.reason
        : String(parsed.confirmationReason || ''),
      blocked: false,
      finalSummary: String(parsed.finalSummary || parsed.stepDescription || 'Completed.'),
    };
  } catch (err) {
    const formatted = formatPublicGeminiError(err);
    throw new Error(formatted.message);
  }
}
