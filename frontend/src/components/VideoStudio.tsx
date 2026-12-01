import React, { useState, useEffect, useRef } from 'react';
import { 
  Video, Upload, X, Copy, Download, RefreshCw, 
  Clock, Play, CheckCircle2, AlertCircle, Sparkles, Layers,
  Square, Info, ChevronDown
} from 'lucide-react';
import { apiGenerate, apiMedia, downloadMedia } from '../api';
import { TaskItem } from '../types';

interface VideoStudioProps {
  models: string[];
  userQuotaRemaining: number;
  quotaCost?: number;
  initialReferenceImage?: string | null;
  initialPrompt?: string;
  userId?: number;
  onRefreshUser: () => void;
  onRequireAuth?: () => void;
}

const VIDEO_PRESETS = [
  { label: '电影级推进镜头', prompt: '摄像机平缓向前推进，特写主体神态与细腻眼神光，背景光斑柔美虚化，电影感色调' },
  { label: '环绕飞行俯拍', prompt: '无人机高空环绕360度平滑飞行，俯瞰宏伟全景，光影逐渐变幻，动态自然流畅' },
  { label: '唯美慢动作', prompt: '慢动作微距拍摄，水滴滴落在花瓣泛起水波涟漪，微风吹拂发丝轻轻飘舞' },
  { label: '赛博疾驰追焦', prompt: '低角度跟拍镜头，在雨夜霓虹流光的赛博朋克街道高速疾驰，轮胎带起水雾光斑' }
];

const ASPECT_RATIOS = [
  { id: '16:9', label: '16:9', desc: '横屏宽画幅' },
  { id: '9:16', label: '9:16', desc: '手机竖屏' },
  { id: '1:1', label: '1:1', desc: '正方形' },
  { id: '4:3', label: '4:3', desc: '传统画幅' },
  { id: '3:4', label: '3:4', desc: '竖向画幅' },
  { id: '21:9', label: '21:9', desc: '电影宽银幕' }
];

export const VideoStudio: React.FC<VideoStudioProps> = ({
  models,
  userQuotaRemaining,
  quotaCost = 5,
  initialReferenceImage,
  initialPrompt,
  userId,
  onRefreshUser,
  onRequireAuth
}) => {
  const [prompt, setPrompt] = useState(() => {
    if (initialPrompt) return initialPrompt;
    try {
      return localStorage.getItem('suberguo_video_prompt') || '';
    } catch {
      return '';
    }
  });
  const [selectedModel, setSelectedModel] = useState(() => {
    try {
      const saved = localStorage.getItem('suberguo_video_model');
      return saved && models && models.includes(saved) ? saved : ((models && models[0]) || '');
    } catch {
      return (models && models[0]) || '';
    }
  });
  const [duration, setDuration] = useState<number>(6);
  const [aspectRatio, setAspectRatio] = useState(() => {
    try {
      return localStorage.getItem('suberguo_video_aspect_ratio') || '16:9';
    } catch {
      return '16:9';
    }
  });
  const [resolution, setResolution] = useState('720p');
  const [referenceImage, setReferenceImage] = useState<string | null>(() => {
    if (initialReferenceImage) return initialReferenceImage;
    try {
      return localStorage.getItem('suberguo_video_ref') || null;
    } catch {
      return null;
    }
  });
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  
  const [currentTask, setCurrentTask] = useState<TaskItem | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pollError, setPollError] = useState(false);
  const [pollRetry, setPollRetry] = useState(0);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollTimerRef = useRef<any>(null);

  const isVeo = selectedModel.toLowerCase().includes('veo');
  const isMuse = selectedModel.toLowerCase().includes('muse');

  useEffect(() => {
    setDuration(current => isVeo ? (current === 6 ? 8 : current) : isMuse ? ([5, 6, 8, 10].includes(current) ? current : 5) : 6);
    if (!isVeo) setResolution('720p');
  }, [isVeo, isMuse]);

  const handleModelChange = (newModel: string) => {
    setSelectedModel(newModel);
    try {
      localStorage.setItem('suberguo_video_model', newModel);
    } catch {}
  };

  // Sync state changes to localStorage
  useEffect(() => {
    try {
      if (prompt) {
        localStorage.setItem('suberguo_video_prompt', prompt);
      } else {
        localStorage.removeItem('suberguo_video_prompt');
      }
    } catch {}
  }, [prompt]);

  useEffect(() => {
    try {
      if (referenceImage) {
        localStorage.setItem('suberguo_video_ref', referenceImage);
      } else {
        localStorage.removeItem('suberguo_video_ref');
      }
    } catch {}
  }, [referenceImage]);

  useEffect(() => {
    if (models && models.length > 0) {
      if (!selectedModel || !models.includes(selectedModel)) {
        setSelectedModel(models[0]);
      }
    } else {
      setSelectedModel('');
    }
  }, [models]);

  useEffect(() => {
    try {
      if (selectedModel) {
        localStorage.setItem('suberguo_video_model', selectedModel);
      }
    } catch {}
  }, [selectedModel]);

  useEffect(() => {
    try {
      localStorage.setItem('suberguo_video_aspect_ratio', aspectRatio);
    } catch {}
  }, [aspectRatio]);

  const handleCancelVideo = async () => {
    if (!currentTask || currentTask.status !== 'processing') return;
    setIsCancelling(true);
    try {
      const res = await apiGenerate.cancelTask(currentTask.id);
      setCurrentTask((prev) => prev ? { ...prev, status: 'failed', error_message: '用户主动中止任务' } : null);
      setCancelNotice(res.message || '已停止视频生成');
      setErrorMsg(null);
      onRefreshUser();
    } catch (err: any) {
      setErrorMsg(err.message || '停止任务失败');
    } finally {
      setIsCancelling(false);
    }
  };

  // Sync initial props
  useEffect(() => {
    if (initialReferenceImage) {
      setReferenceImage(initialReferenceImage);
      try {
        localStorage.setItem('suberguo_video_ref', initialReferenceImage);
      } catch {}
    }
    if (initialPrompt) {
      setPrompt(initialPrompt);
      try {
        localStorage.setItem('suberguo_video_prompt', initialPrompt);
      } catch {}
    }
  }, [initialReferenceImage, initialPrompt]);

  // Check active tasks on mount
  useEffect(() => {
    apiGenerate.getActiveTasks().then((active) => {
      if (active && active.length > 0) {
        setCurrentTask(active[0]);
      }
    }).catch(() => {});
  }, []);

  // Polling loop for running task & 1-second elapsed timer
  useEffect(() => {
    if (currentTask && currentTask.status === 'processing') {
      setPollError(false);
      let pollFailures = 0;
      let pollInFlight = false;
      let alive = true;
      let startTime = Date.now();
      if (currentTask.created_at) {
        const utcStr = currentTask.created_at.includes('T')
          ? currentTask.created_at
          : currentTask.created_at.replace(' ', 'T') + 'Z';
        const parsed = new Date(utcStr).getTime();
        if (!isNaN(parsed) && parsed <= Date.now()) {
          startTime = parsed;
        }
      }

      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));

      // 1-second ticker for smooth elapsed seconds counting
      const tickTimer = setInterval(() => {
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));
      }, 1000);

      // Polling backend status every 3s
      const pollTimer = setInterval(async () => {
        if (pollInFlight) return;
        pollInFlight = true;
        try {
          const updated = await apiGenerate.getTask(currentTask.id);
          if (!alive) return;
          pollFailures = 0;
          setCurrentTask(updated);
          if (updated.status === 'completed' || updated.status === 'failed') {
            clearInterval(tickTimer);
            clearInterval(pollTimer);
            onRefreshUser();
          }
        } catch (e) {
          // ponytail: pause after five failures; manual retry preserves the real background task.
          if (alive && ++pollFailures >= 5) {
            clearInterval(tickTimer);
            clearInterval(pollTimer);
            setPollError(true);
          }
        } finally {
          pollInFlight = false;
        }
      }, 3000);
      pollTimerRef.current = pollTimer;

      return () => {
        alive = false;
        clearInterval(tickTimer);
        clearInterval(pollTimer);
      };
    }
  }, [currentTask?.id, currentTask?.status, pollRetry]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setErrorMsg(null);
    try {
      const res = await apiMedia.upload(file);
      setReferenceImage(res.url);
      try {
        localStorage.setItem('suberguo_video_ref', res.url);
      } catch {}
    } catch (err: any) {
      setErrorMsg(err.message || '上传参考图失败，请检查网络或重新选择图片');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleGenerate = async () => {
    if (isUploading || isSubmitting || currentTask?.status === 'processing') return;
    if (!userId) {
      if (onRequireAuth) {
        onRequireAuth();
      } else {
        setErrorMsg('您尚未登录，请先点击右上角「登录/注册」账号后再生成视频');
      }
      return;
    }
    if (!prompt.trim()) {
      setErrorMsg('请输入视频动作或运镜提示词');
      return;
    }
    if (userQuotaRemaining <= 0) {
      setErrorMsg('您的 VIP 会员已到期或尚未开通，请点击右上角激活会员');
      return;
    }
    if (isVeo) {
      if (![5, 6, 8, 10].includes(duration)) {
        setErrorMsg('VEO 模型支持 5 秒、6 秒、8 秒、10 秒 时长规格');
        return;
      }
      if (!['720p', '1080p'].includes(resolution.toLowerCase())) {
        setErrorMsg('VEO 模型支持 720P 及 1080P 画质规格');
        return;
      }
    } else if (isMuse) {
      if (![5, 6, 8, 10].includes(duration) || resolution !== '720p') {
        setErrorMsg('MUSE 模型支持 5、6、8、10 秒时长，已重置为 5 秒和 720P。');
        setDuration(5);
        setResolution('720p');
        return;
      }
    } else {
      if (duration !== 6 || resolution !== '720p') {
        setErrorMsg('当前模型目前只支持生成 6 秒时长、720P 画质视频，已为您重置为 6 秒和 720P。');
        setDuration(6);
        setResolution('720p');
        return;
      }
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    setElapsedSeconds(0);

    try {
      const res = await apiGenerate.generateVideo({
        prompt: prompt.trim(),
        model: selectedModel,
        duration,
        aspect_ratio: aspectRatio,
        resolution,
        reference_image: referenceImage || undefined
      });

      setCurrentTask({
        id: res.task_id,
        type: 'video',
        model: selectedModel,
        prompt: prompt.trim(),
        status: 'processing',
        progress: 10,
        created_at: new Date().toISOString()
      });
      onRefreshUser();
    } catch (err: any) {
      setErrorMsg(err.message || '提交视频任务失败');
      onRefreshUser();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 max-w-7xl mx-auto py-1 sm:py-4">
      {/* Left Control Panel (7 cols) */}
      <div className="lg:col-span-7 space-y-4 sm:space-y-6">
        <div className="glass-panel rounded-xl sm:rounded-2xl p-3.5 sm:p-6 shadow-xl space-y-4 sm:space-y-6">
          <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4">
            <div className="flex items-center gap-2 sm:gap-2.5">
              <Video className="w-4 h-4 sm:w-5 sm:h-5 text-brand-400" />
              <h2 className="text-base sm:text-lg font-bold text-white tracking-wide">视频创作工坊</h2>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-[11px] sm:text-xs font-medium flex items-center gap-1 sm:gap-1.5">
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-400" />
                <span>AI 电影级运镜生成</span>
              </span>
            </div>
          </div>

          {/* Prompt Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <label className="font-semibold flex items-center gap-1.5">
                <span>动作与镜头描述 (Prompt)</span>
                <span className="text-red-400">*</span>
              </label>
              <div className="flex items-center gap-2">
                {prompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrompt('');
                      try {
                        localStorage.removeItem('suberguo_video_prompt');
                      } catch {}
                    }}
                    className="text-slate-500 hover:text-slate-300 text-[11px] transition-colors"
                  >
                    清空
                  </button>
                )}
                <span className="text-slate-500">{prompt.length} 字符</span>
              </div>
            </div>

            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="描述画面中的动作、镜头运动（推进/拉远/环绕/平移）、光影变化与氛围..."
              className="w-full bg-slate-900/90 border border-white/10 rounded-xl p-3 sm:p-3.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500 transition-all resize-none"
            />

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none flex-nowrap pt-1">
              <span className="text-[11px] text-slate-500 shrink-0 mr-1">运镜灵点:</span>
              {VIDEO_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setPrompt(p.prompt)}
                  className="shrink-0 px-2.5 py-1 rounded-md bg-slate-800/80 hover:bg-brand-500/20 text-slate-300 hover:text-brand-300 border border-white/5 text-[11px] transition-all whitespace-nowrap"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Reference Image for Img2Video */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>起始参考图 (可选，用于图生视频)</span>
              </span>
              {referenceImage && (
                <button
                  onClick={() => {
                    setReferenceImage(null);
                    try {
                      localStorage.removeItem('suberguo_video_ref');
                    } catch {}
                  }}
                  className="text-red-400 hover:text-red-300 text-[11px] flex items-center gap-1"
                >
                  <X className="w-3 h-3" /> 移除参考图
                </button>
              )}
            </label>

            {referenceImage ? (
              <div className="relative w-36 h-28 rounded-xl overflow-hidden border border-brand-500/40 group">
                <img src={referenceImage} alt="Reference" className="w-full h-full object-cover" />
                <button
                  onClick={() => {
                    setReferenceImage(null);
                    try {
                      localStorage.removeItem('suberguo_video_ref');
                    } catch {}
                  }}
                  className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white hover:bg-red-600 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border border-dashed border-white/15 hover:border-brand-500/50 rounded-xl p-4 text-center cursor-pointer bg-slate-900/40 hover:bg-slate-900/80 transition-all flex flex-col items-center justify-center gap-1.5"
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept="image/*"
                  className="hidden"
                />
                <Upload className="w-5 h-5 text-slate-400" />
                <div className="text-xs text-slate-300 font-medium">
                  {isUploading ? '正在上传中...' : '点击或拖拽上传起始参考帧 (JPG/PNG)'}
                </div>
                <div className="text-[10px] text-slate-500">
                  视频将以该图为第一帧延伸出逼真的动态运镜与物理动态
                </div>
              </div>
            )}
          </div>

          {/* Video Model Selector */}
          <div className="space-y-2">
            <label htmlFor="video-generation-model" className="text-xs font-semibold text-slate-300">
              视频生成模型
            </label>
            <div className="relative">
              <select 
                id="video-generation-model" 
                value={selectedModel} 
                disabled={isSubmitting || currentTask?.status === 'processing' || !models || models.length === 0}
                onChange={e => handleModelChange(e.target.value)}
                style={{ colorScheme: 'dark' }}
                className="w-full appearance-none bg-slate-900 border border-white/10 rounded-xl p-2.5 pr-8 text-xs text-white focus:outline-none focus:border-brand-500 disabled:opacity-50 cursor-pointer"
              >
                {models && models.length > 0 ? (
                  models.map(model => (
                    <option key={model} value={model}>{model}</option>
                  ))
                ) : (
                  <option value="" disabled>⚠️ 当前暂无可用的视频生成模型（已隐藏）</option>
                )}
              </select>
              <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            </div>
            {(!models || models.length === 0) ? (
              <p className="text-[11px] text-amber-400 font-medium">当前视频模型均已被管理员隐藏，暂不开放视频生成功能。</p>
            ) : (
              <p className="text-[11px] text-slate-500">可自由选择视频生成大模型，随上游 API 渠道自动更新。</p>
            )}
          </div>

          {/* Duration Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300">
                视频生成时长 <span className="text-red-400">*</span>
              </label>
              <span className="text-[11px] text-brand-400 font-medium">
                {isVeo ? 'VEO 原生推荐 8 秒' : isMuse ? 'MUSE 支持 5 / 6 / 8 / 10 秒' : '推荐 6 秒'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {(isVeo
                ? [
                    { sec: 5, label: '5 秒', desc: '快速生成', enabled: true },
                    { sec: 6, label: '6 秒', desc: '标准分镜', enabled: true },
                    { sec: 8, label: '8 秒', desc: '原生推荐', enabled: true },
                    { sec: 10, label: '10 秒', desc: '进阶时长', enabled: true },
                  ]
                : isMuse ? [
                    { sec: 5, label: '5 秒', desc: '快速生成', enabled: true },
                    { sec: 6, label: '6 秒', desc: '标准时长', enabled: true },
                    { sec: 8, label: '8 秒', desc: '标准时长', enabled: true },
                    { sec: 10, label: '10 秒', desc: '进阶时长', enabled: true },
                  ]
                : [
                    { sec: 5, label: '5 秒', desc: '暂未开放', enabled: false },
                    { sec: 6, label: '6 秒', desc: '最佳时长', enabled: true },
                    { sec: 8, label: '8 秒', desc: '暂未开放', enabled: false },
                    { sec: 10, label: '10 秒', desc: '暂未开放', enabled: false },
                  ]
              ).map((d) => (
                <button
                  key={d.sec}
                  type="button"
                  disabled={!d.enabled}
                  onClick={() => d.enabled && setDuration(d.sec)}
                  className={`p-2.5 rounded-xl border text-center transition-all ${
                    d.enabled
                      ? duration === d.sec
                        ? 'border-brand-500 bg-brand-500/15 text-white shadow-sm shadow-brand-500/30 ring-1 ring-brand-500/50'
                        : 'border-white/5 bg-slate-900/60 text-slate-400 hover:border-white/20'
                      : 'border-white/5 bg-slate-900/30 text-slate-600 cursor-not-allowed opacity-40'
                  }`}
                  title={!d.enabled ? '该模型暂未开放此规格' : undefined}
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className={`text-xs font-bold ${!d.enabled ? 'line-through' : ''}`}>{d.label}</span>
                    {d.enabled && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>}
                  </div>
                  <div className={`text-[10px] mt-0.5 ${d.enabled ? 'text-brand-300 font-medium' : 'text-slate-500'}`}>
                    {d.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio Selector */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300">画面画幅比例</label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {ASPECT_RATIOS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setAspectRatio(r.id)}
                  className={`p-2.5 rounded-xl border text-center transition-all flex flex-col items-center justify-center gap-1 ${
                    aspectRatio === r.id
                      ? 'border-brand-500 bg-brand-500/15 text-white shadow-sm shadow-brand-500/30'
                      : 'border-white/5 bg-slate-900/60 text-slate-400 hover:border-white/20'
                  }`}
                >
                  <span className="text-xs font-bold">{r.label}</span>
                  <span className="text-[10px] text-slate-500">{r.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Resolution Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300">
                输出画质 <span className="text-red-400">*</span>
              </label>
              <span className="text-[11px] text-brand-400 font-medium">
                {isVeo ? 'VEO 支持 720P / 1080P' : '推荐 720P'}
              </span>
            </div>
            <div className="flex gap-3">
              {[
                { id: '480p', label: '480P', desc: '暂未开放', enabled: false },
                { id: '720p', label: '720P', desc: '高清画质', enabled: true },
                { id: '1080p', label: '1080P', desc: isVeo ? 'VEO 超清' : '暂未开放', enabled: isVeo }
              ].map((res) => (
                <button
                  key={res.id}
                  type="button"
                  disabled={!res.enabled}
                  onClick={() => res.enabled && setResolution(res.id)}
                  className={`flex-1 py-2.5 px-2 rounded-xl border text-xs font-semibold transition-all flex flex-col items-center justify-center gap-0.5 ${
                    res.enabled
                      ? resolution === res.id
                        ? 'border-brand-500 bg-brand-500/15 text-white ring-1 ring-brand-500/50 shadow-sm shadow-brand-500/30'
                        : 'border-white/5 bg-slate-900/60 text-slate-400 hover:border-white/20'
                      : 'border-white/5 bg-slate-900/30 text-slate-600 cursor-not-allowed opacity-40'
                  }`}
                  title={!res.enabled ? '该模型暂未开放此画质规格' : undefined}
                >
                  <div className="flex items-center gap-1">
                    <span className={!res.enabled ? 'line-through' : ''}>{res.label}</span>
                    {res.enabled && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>}
                  </div>
                  <span className={`text-[10px] ${res.enabled ? 'text-brand-300 font-normal' : 'text-slate-500 font-normal'}`}>
                    {res.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Cancel Notice Alert */}
          {cancelNotice && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{cancelNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCancelNotice(null)}
                className="text-amber-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Error Message Alert */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Generate / Stop Button Area */}
          {currentTask && currentTask.status === 'processing' ? (
            <div className="flex flex-col sm:flex-row gap-2 sm:gap-2.5">
              <button
                disabled
                className="flex-1 py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 bg-slate-800/90 border border-purple-500/30 text-purple-300 cursor-wait shadow-lg"
              >
                {pollError ? <AlertCircle className="w-4 h-4 text-amber-400" /> : <RefreshCw className="w-4 h-4 animate-spin text-purple-400" />}
                <span>{pollError ? '任务状态暂时无法确认' : `视频渲染中 (${elapsedSeconds}s)`}</span>
              </button>
              <button
                type="button"
                onClick={handleCancelVideo}
                disabled={isCancelling}
                className="w-full sm:w-auto px-6 py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-1.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-white border border-rose-500/40 transition-all hover:scale-[1.02] shadow-lg shadow-rose-500/20 active:scale-95"
                title="立即停止当前视频生成"
              >
                <Square className="w-4 h-4 fill-current text-rose-400" />
                <span>{isCancelling ? '正在停止...' : '停止生成'}</span>
              </button>
            </div>
          ) : (
            <button
              onClick={handleGenerate}
              disabled={isUploading || isSubmitting || userQuotaRemaining <= 0 || !models || models.length === 0}
              className={`w-full py-3 sm:py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-lg ${
                isUploading || isSubmitting || userQuotaRemaining <= 0 || !models || models.length === 0
                  ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white shadow-brand-600/30 hover:shadow-brand-500/50 hover:scale-[1.01]'
              }`}
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin text-white" />
                  <span>正在提交视频生成任务...</span>
                </>
              ) : !models || models.length === 0 ? (
                <>
                  <Video className="w-4 h-4 text-slate-500" />
                  <span>暂无可用视频模型（已被管理员隐藏）</span>
                </>
              ) : (
                <>
                  <Video className="w-4 h-4 text-amber-300" />
                  <span>立即生成视频</span>
                  <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 text-xs font-semibold text-amber-300 border border-amber-500/30">
                    ⚡ VIP畅享 · 无限制
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Right Result Preview (5 cols) */}
      <div className="lg:col-span-5 space-y-4">
        <div className="glass-panel rounded-xl sm:rounded-2xl p-3.5 sm:p-6 shadow-xl h-full flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-white/5 pb-3 sm:pb-4 mb-3 sm:mb-4">
              <h3 className="text-sm font-bold text-slate-200">视频播放与生成状态</h3>
              {currentTask?.status === 'completed' && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> 渲染完成
                </span>
              )}
            </div>

            {/* Display Area */}
            <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-slate-950/80 border border-white/10 flex items-center justify-center">
              {currentTask?.status === 'completed' && currentTask.result_url ? (
                <video
                  src={currentTask.result_url}
                  poster={currentTask.result_url?.replace(/\.mp4$/i, '.jpg')}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : currentTask?.status === 'processing' && pollError ? (
                <div role="alert" className="flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="w-8 h-8 text-amber-400" />
                  <div className="text-sm font-semibold text-amber-300">暂时无法查询任务进度</div>
                  <div className="text-xs text-slate-400">连续查询失败，已暂停自动查询。后台任务可能仍在生成，点击下方按钮重新查询。</div>
                  <button type="button" onClick={() => setPollRetry(value => value + 1)}
                    className="rounded-lg bg-brand-600 px-4 py-2 text-sm text-white hover:bg-brand-500">重新查询进度</button>
                </div>
              ) : currentTask?.status === 'processing' ? (
                <div className="flex flex-col items-center justify-center gap-3 sm:gap-4 p-4 sm:p-6 text-center w-full px-4 sm:px-8">
                  <div className="w-14 h-14 rounded-2xl bg-brand-500/20 border border-brand-500/40 flex items-center justify-center text-brand-400 animate-pulse">
                    <RefreshCw className="w-7 h-7 animate-spin" />
                  </div>
                  
                  <div className="w-full space-y-2">
                    <div className="text-xs text-slate-300 font-medium">正在渲染视频帧序列...</div>
                    <div className="text-xs font-mono text-brand-400 font-semibold bg-slate-900/80 px-3 py-1 rounded-full border border-white/5 inline-block">
                      已耗时: {elapsedSeconds} 秒
                    </div>
                    <div className="text-[11px] text-slate-500">视频通常需 30~90 秒，请稍候</div>

                    <button
                      type="button"
                      onClick={handleCancelVideo}
                      disabled={isCancelling}
                      className="mt-3 w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 hover:text-white border border-rose-500/30 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all hover:scale-[1.01] active:scale-95 shadow-sm shadow-rose-500/10"
                    >
                      <Square className="w-3.5 h-3.5 fill-current text-rose-400" />
                      <span>{isCancelling ? '正在中止...' : '中止当前视频生成'}</span>
                    </button>
                  </div>
                </div>
              ) : currentTask?.status === 'failed' ? (
                <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-red-400">
                  <AlertCircle className="w-8 h-8 text-red-500" />
                  <div className="text-xs font-semibold">视频生成未成功</div>
                  <div className="text-[11px] text-slate-400">{currentTask.error_message || '上游超时或模型报错'}</div>
                  <div className="text-[11px] text-slate-400 mt-1">VIP 会员可随时重新提交生成</div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-500">
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-white/5 flex items-center justify-center">
                    <Play className="w-5 h-5 text-slate-600" />
                  </div>
                  <div className="text-xs">在左侧设置运镜提示词并点击生成</div>
                  <div className="text-[11px]">生成完成后可在线流畅循环播放并下载 MP4</div>
                </div>
              )}
            </div>
          </div>

          {/* Action Bar when video generated */}
          {currentTask?.status === 'completed' && currentTask.result_url && (
            <div className="mt-4 pt-4 border-t border-white/5 space-y-2">
              <div className="flex gap-2">
                <button
                  onClick={handleCopyPrompt}
                  className="flex-1 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5 border border-white/5 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? '提示词已复制' : '复制提示词'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadMedia(currentTask.result_url!, `suberguo_${currentTask.id}.mp4`)}
                  className="flex-1 py-2 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-md shadow-brand-600/30 transition-all"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载 MP4 视频</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
