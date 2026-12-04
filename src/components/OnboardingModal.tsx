import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Image as ImageIcon,
  ShieldCheck,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { UserProfile } from '../types/sentex';
import {
  getDesktopAutoStart,
  isDesktopAppEnvironment,
  setDesktopAutoStart,
} from '../lib/commandExecutor';

interface OnboardingModalProps {
  profile: UserProfile;
  onUpdateProfile: (patch: Partial<UserProfile>) => Promise<void>;
  onClose: () => void;
}

export async function compressReferenceImageToDataUrl(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export function OnboardingModal({ profile, onUpdateProfile, onClose }: OnboardingModalProps) {
  const [step, setStep] = useState(1);
  const [preferredName, setPreferredName] = useState(profile.preferredName || profile.displayName || 'Operator');
  const [workSummary, setWorkSummary] = useState(profile.workSummary || '');
  const [interests, setInterests] = useState(profile.interests || '');
  const [language, setLanguage] = useState<UserProfile['language']>(profile.language || 'roman-ur');
  const [voiceGender, setVoiceGender] = useState<UserProfile['voiceGender']>(profile.voiceGender || 'male');
  const [refImageUrl, setRefImageUrl] = useState(profile.referenceImageDataUrl || '');
  const [refImageName, setRefImageName] = useState(profile.referenceImageName || '');
  const [imgError, setImgError] = useState<string | null>(null);
  const [autoStart, setAutoStart] = useState(false);
  const [saving, setSaving] = useState(false);

  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isDesktopAppEnvironment();

  useEffect(() => {
    if (inDesktop) {
      void getDesktopAutoStart().then(setAutoStart);
    }
  }, [inDesktop]);

  const handleReferenceUpload = async (file?: File) => {
    if (!file) return;
    setImgError(null);
    if (!file.type.startsWith('image/')) {
      setImgError('Please select an image file (PNG, JPG, WebP).');
      return;
    }
    try {
      const compactUrl = await compressReferenceImageToDataUrl(file);
      setRefImageUrl(compactUrl);
      setRefImageName(file.name);
    } catch {
      setImgError('Could not process that image file.');
    }
  };

  const finishOnboarding = async () => {
    setSaving(true);
    try {
      if (inDesktop) {
        await setDesktopAutoStart(autoStart);
      }
      await onUpdateProfile({
        displayName: preferredName.trim() || profile.displayName || 'Operator',
        preferredName: preferredName.trim() || 'Operator',
        workSummary: workSummary.trim(),
        interests: interests.trim(),
        language,
        voiceGender,
        voiceName: voiceGender === 'female' ? 'Kore' : 'Charon',
        referenceImageDataUrl: refImageUrl || undefined,
        referenceImageName: refImageName || undefined,
        autoStartPcRuntime: autoStart,
        onboardingCompleted: true,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#020A0C]/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="sentex-panel-active rounded-2xl max-w-xl w-full p-6 space-y-5 shadow-2xl bg-[#062126] border border-[#00D8E8]">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-[#00D8E8]/30 pb-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-[#00F0FF]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#FFFFFF]">
                SENTEX AI — One-Time Setup
              </h2>
              <p className="text-[11px] text-[#7CC4CB]">Step {step} of 4</p>
            </div>
          </div>
          <button
            onClick={() => void finishOnboarding()}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs text-[#7CC4CB] hover:text-[#FFFFFF]"
          >
            Skip <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Step 1: Identity & Context */}
        {step === 1 && (
          <div className="space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
              Operator Profile &amp; Context
            </h3>
            <div className="space-y-1">
              <label className="text-xs text-[#7CC4CB]">How should SENTEX address you?</label>
              <input
                value={preferredName}
                onChange={(e) => setPreferredName(e.target.value)}
                placeholder="Your name..."
                className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#7CC4CB]">What do you mainly work on? (Optional)</label>
              <input
                value={workSummary}
                onChange={(e) => setWorkSummary(e.target.value)}
                placeholder="e.g. Trading analysis, software engineering, business operations"
                className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#7CC4CB]">Key topics you track (Optional)</label>
              <input
                value={interests}
                onChange={(e) => setInterests(e.target.value)}
                placeholder="e.g. Gold XAU/USD, Lahore weather, AI tech news"
                className="w-full rounded-xl bg-[#020A0C] border border-[#00D8E8]/40 px-3 py-2 text-xs text-[#FFFFFF] placeholder:text-[#7CC4CB]/55 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>
          </div>
        )}

        {/* Step 2: Language & Voice Persona */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-[#00F0FF]" />
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                Language &amp; Voice Persona
              </h3>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'roman-ur' as const, label: 'Roman Urdu + Urdu Voice' },
                { id: 'en' as const, label: 'English' },
                { id: 'ur' as const, label: 'Urdu (اردو)' },
              ].map((l) => (
                <button
                  key={l.id}
                  onClick={() => setLanguage(l.id)}
                  className={`p-3 rounded-xl border text-xs font-medium transition-colors ${
                    language === l.id
                      ? 'bg-[#0E4A52] border-[#00F0FF] text-[#FFFFFF] font-semibold'
                      : 'bg-[#020A0C]/75 border-[#00D8E8]/35 text-[#7CC4CB] hover:text-[#FFFFFF]'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: 'male' as const, title: 'Male Agent (Charon)', sub: 'Calm, expressive neural voice' },
                { id: 'female' as const, title: 'Female Agent (Kore)', sub: 'Warm, articulate neural voice' },
              ].map((v) => (
                <button
                  key={v.id}
                  onClick={() => setVoiceGender(v.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    voiceGender === v.id
                      ? 'bg-[#0E4A52] border-[#00F0FF] text-[#FFFFFF]'
                      : 'bg-[#020A0C]/75 border-[#00D8E8]/35 text-[#7CC4CB]'
                  }`}
                >
                  <div className="text-xs font-semibold">{v.title}</div>
                  <div className="text-[11px] opacity-80">{v.sub}</div>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                setImgError(null);
                const sample =
                  language === 'en'
                    ? `Hello! SENTEX ${voiceGender} voice agent is ready.`
                    : `Assalam-o-Alaikum! Main SENTEX ka ${voiceGender} voice agent hoon.`;
                try {
                  const res = await fetch('/api/ai/tts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      text: sample,
                      language,
                      voiceGender,
                      voiceName: voiceGender === 'female' ? 'Kore' : 'Charon',
                    }),
                  });
                  const data = (await res.json().catch(() => ({}))) as { audioDataUrl?: string; error?: string };
                  if (!res.ok || !data.audioDataUrl) {
                    setImgError(data.error || 'Voice preview is currently unavailable.');
                    return;
                  }
                  const a = new Audio(data.audioDataUrl);
                  await a.play();
                } catch (e) {
                  setImgError(e instanceof Error ? e.message : 'Unable to play voice preview.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 hover:border-[#00F0FF] text-xs text-[#FFFFFF]"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#00F0FF]" />
              Preview {voiceGender === 'male' ? 'Male (Charon)' : 'Female (Kore)'} Voice
            </button>
          </div>
        )}

        {/* Step 3: Optional Personal Reference Image */}
        {step === 3 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#00F0FF]" />
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                Personal Reference Image (Optional)
              </h3>
            </div>
            <p className="text-xs text-[#7CC4CB]">
              Optionally attach a Personal Reference Image for your workspace sessions. You can preview, replace, or skip this anytime.
            </p>

            <input
              ref={imgInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleReferenceUpload(e.target.files?.[0])}
            />

            {imgError && (
              <div className="rounded-xl bg-red-950/40 border border-red-800 px-3 py-2 text-xs text-red-300">
                {imgError}
              </div>
            )}

            {refImageUrl ? (
              <div className="rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/40 p-3 flex items-center gap-4">
                <img
                  src={refImageUrl}
                  alt="Personal Reference"
                  className="w-20 h-20 rounded-xl object-cover border border-[#00F0FF]"
                />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="text-xs font-medium text-[#FFFFFF] truncate">
                    {refImageName || 'Personal Reference Image'}
                  </div>
                  <button
                    onClick={() => imgInputRef.current?.click()}
                    className="px-3.5 py-1 rounded-full bg-[#0E4A52] border border-[#00D8E8]/50 text-xs text-[#FFFFFF] hover:border-[#00F0FF]"
                  >
                    Replace
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => imgInputRef.current?.click()}
                className="w-full py-6 rounded-xl border border-dashed border-[#00D8E8]/40 bg-[#020A0C]/75 hover:border-[#00F0FF] flex flex-col items-center gap-2 text-xs text-[#7CC4CB]"
              >
                <Upload className="w-5 h-5 text-[#00F0FF]" />
                <span>Upload Personal Reference Image</span>
              </button>
            )}
          </div>
        )}

        {/* Step 4: Security & Desktop Agent */}
        {step === 4 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#00F0FF]" />
              <h3 className="font-display text-sm font-semibold text-[#FFFFFF]">
                Security &amp; Desktop Integration
              </h3>
            </div>
            <p className="text-xs text-[#7CC4CB] leading-relaxed">
              SENTEX is fully integrated into your desktop environment. All permissions are securely saved in your encrypted workspace profile.
            </p>

            {inDesktop && (
              <label className="flex items-center gap-3 p-3 rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/35 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                  className="accent-[#00F0FF]"
                />
                <div>
                  <div className="text-xs font-medium text-[#FFFFFF]">Start SENTEX with Windows / System Boot</div>
                  <div className="text-[11px] text-[#7CC4CB]">Automatically initialize background intelligence service</div>
                </div>
              </label>
            )}

            <div className="rounded-xl bg-[#020A0C]/75 border border-[#00D8E8]/35 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-[#FFFFFF]">Security Status</div>
              <div className="flex items-center gap-2 text-xs text-[#7CC4CB]">
                <CheckCircle2 className="w-4 h-4 text-[#00E676]" />
                <span>Encrypted local profile &amp; memory sync ready</span>
              </div>
              <div className="flex items-center gap-2 text-xs text-[#7CC4CB]">
                <CheckCircle2 className="w-4 h-4 text-[#00E676]" />
                <span>Native Windows PC automation bridge active</span>
              </div>
            </div>
          </div>
        )}

        {/* Footer Navigation */}
        <div className="flex items-center justify-between pt-2 border-t border-[#00D8E8]/25">
          {step > 1 ? (
            <button
              onClick={() => setStep(step - 1)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#020A0C] border border-[#00D8E8]/45 hover:border-[#00F0FF] text-xs font-medium text-[#FFFFFF]"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          ) : (
            <div />
          )}

          {step < 4 ? (
            <button
              onClick={() => setStep(step + 1)}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/65 text-xs font-semibold text-[#FFFFFF]"
            >
              Next <ArrowRight className="w-3.5 h-3.5 text-[#00F0FF]" />
            </button>
          ) : (
            <button
              onClick={() => void finishOnboarding()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0E4A52] hover:bg-[#13606B] border border-[#00D8E8]/65 text-xs font-semibold text-[#FFFFFF] disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4 text-[#00E676]" /> {saving ? 'Initializing...' : 'Launch SENTEX AI'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
