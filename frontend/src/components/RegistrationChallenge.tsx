import React, { useEffect, useRef, useState } from 'react';
import { apiAuth } from '../api';

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
let scriptPromise: Promise<Turnstile> | null = null;

function loadChallenge(): Promise<Turnstile> {
  const api = () => (window as Window & { turnstile?: Turnstile }).turnstile;
  if (api()) return Promise.resolve(api()!);
  if (!scriptPromise) {
    scriptPromise = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      const fail = () => { window.clearTimeout(timeout); script.remove(); reject(new Error('验证组件加载失败，请检查网络后重试')); };
      const timeout = window.setTimeout(fail, 20000);
      script.onload = () => {
        window.clearTimeout(timeout);
        if (api()) resolve(api()!); else fail();
      };
      script.onerror = fail;
      document.head.appendChild(script);
    }).catch(error => { scriptPromise = null; throw error; });
  }
  return scriptPromise;
}

export const RegistrationChallenge: React.FC<{ onToken: (token: string) => void; onInviteMode?: (required: boolean) => void }> = ({ onToken, onInviteMode }) => {
  const container = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState('正在加载真人验证…');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let widget: string | undefined;
    let api: Turnstile | undefined;
    onToken('');
    setFailed(false);
    setMessage('正在加载真人验证…');
    (async () => {
      try {
        const config = await apiAuth.registrationConfig();
        if (cancelled) return;
        onInviteMode?.(config.require_invite_code);
        if (!config.site_key) throw new Error('注册验证服务暂不可用，请稍后重试');
        api = await loadChallenge();
        if (cancelled || !container.current) return;
        setMessage('请完成下方真人验证');
        widget = api.render(container.current, {
          sitekey: config.site_key, action: 'register', theme: 'dark', language: 'zh-cn',
          size: container.current.clientWidth < 300 ? 'compact' : 'flexible',
          'refresh-expired': 'auto',
          callback: (token: string) => {
            if (cancelled) return;
            onToken(token); setFailed(false); setMessage('真人验证已通过');
          },
          'expired-callback': () => {
            if (cancelled) return;
            onToken(''); setMessage('验证已过期，请重新验证');
          },
          'error-callback': () => {
            if (cancelled) return true;
            onToken(''); setFailed(true); setMessage('验证加载失败，请检查网络后重试');
            return true;
          },
        });
      } catch (error) {
        if (!cancelled) { setFailed(true); setMessage(error instanceof Error ? error.message : '验证暂不可用，请重试'); }
      }
    })();
    return () => {
      cancelled = true;
      onToken('');
      if (widget !== undefined && api) api.remove(widget);
    };
  }, [attempt, onToken, onInviteMode]);
  return <div className="space-y-2" aria-label="注册真人验证">
    <div ref={container} />
    <p role="status" className={failed ? 'text-[11px] text-amber-300' : 'text-[11px] text-slate-400'}>{message}</p>
    {failed && <button type="button" onClick={() => setAttempt(n => n + 1)} className="text-xs text-brand-300 underline">重试验证</button>}
  </div>;
};
