import React, { useState, useEffect, useRef } from 'react';
import { 
  Scissors, Film, Upload, Plus, Trash2, ArrowUp, ArrowDown, Play, Pause, 
  RotateCcw, Download, CheckCircle2, AlertCircle, RefreshCw, Sparkles, 
  ChevronRight, Layers, Clapperboard, FolderHeart, X, Info, Check
} from 'lucide-react';
import { apiEditor, downloadMedia } from '../api';
import { EditorClip, TaskItem } from '../types';

interface VideoEditorProps {
  initialVideoUrl?: string | null;
  onRefreshUser?: () => void;
  onNavigateToGallery?: () => void;
}

export const VideoEditor: React.FC<VideoEditorProps> = ({
  initialVideoUrl,
  onRefreshUser,
  onNavigateToGallery
}) => {
  // Current active video being edited
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(initialVideoUrl || null);
  const [activeVideoPoster, setActiveVideoPoster] = useState<string | null>(null);
  const [activeVideoDuration, setActiveVideoDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Trimming range [startTime, endTime]
  const [startTime, setStartTime] = useState<number>(0);
  const [endTime, setEndTime] = useState<number>(6);
  const [isTrimming, setIsTrimming] = useState<boolean>(false);

  // Storyboard clips for merging
  const [storyboardClips, setStoryboardClips] = useState<EditorClip[]>([]);
  const [aspectRatio, setAspectRatio] = useState<string>('16:9');
  const [mergeTitle, setMergeTitle] = useState<string>('AI 精彩运镜合辑');

  // Merging task state
  const [isMerging, setIsMerging] = useState<boolean>(false);
  const [currentMergeTask, setCurrentMergeTask] = useState<TaskItem | null>(null);
  const [mergeElapsed, setMergeElapsed] = useState<number>(0);

  // Modals & helpers
  const [isGalleryModalOpen, setIsGalleryModalOpen] = useState<boolean>(false);
  const [galleryVideos, setGalleryVideos] = useState<Array<{ id: string; prompt: string; result_url: string; created_at: string }>>([]);
  const [selectedGalleryIds, setSelectedGalleryIds] = useState<string[]>([]);
  const [isDirectUploading, setIsDirectUploading] = useState<boolean>(false);
  const [isLoadingGallery, setIsLoadingGallery] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [previewClipUrl, setPreviewClipUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const storyboardUploadInputRef = useRef<HTMLInputElement>(null);
  const mergePollTimer = useRef<any>(null);

  // Handle external video input if provided
  useEffect(() => {
    if (initialVideoUrl) {
      setActiveVideoUrl(initialVideoUrl);
      setActiveVideoPoster(initialVideoUrl.replace(/\.mp4$/i, '.jpg'));
    }
  }, [initialVideoUrl]);

  // Load video metadata when activeVideoUrl changes
  useEffect(() => {
    if (!activeVideoUrl) return;
    apiEditor.probe(activeVideoUrl)
      .then((res) => {
        const dur = Math.max(1, res.duration || 6);
        setActiveVideoDuration(dur);
        setStartTime(0);
        setEndTime(dur);
      })
      .catch(() => {
        // Fallback probe
        setActiveVideoDuration(6);
        setStartTime(0);
        setEndTime(6);
      });
  }, [activeVideoUrl]);

  // Track video playback time
  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration;
      if (dur && !isNaN(dur) && dur > 0) {
        setActiveVideoDuration(dur);
        if (endTime <= 0 || endTime > dur) {
          setEndTime(dur);
        }
      }
      try {
        if (videoRef.current.currentTime === 0) {
          videoRef.current.currentTime = 0.001;
        }
      } catch {}
    }
  };

  const togglePlayPause = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  // Play only the selected range
  const handlePlayRange = () => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = startTime;
    videoRef.current.play();
    setIsPlaying(true);

    const checkTime = () => {
      if (!videoRef.current) return;
      if (videoRef.current.currentTime >= endTime) {
        videoRef.current.pause();
        setIsPlaying(false);
        videoRef.current.removeEventListener('timeupdate', checkTime);
      }
    };
    videoRef.current.addEventListener('timeupdate', checkTime);
  };

  // Local video upload
  const handleUploadVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setErrorMsg(null);
    try {
      const res = await apiEditor.upload(file);
      setActiveVideoUrl(res.url);
      setActiveVideoPoster(res.poster_url || res.url.replace(/\.mp4$/i, '.jpg'));
      setActiveVideoDuration(res.duration || 6);
      setStartTime(0);
      setEndTime(res.duration || 6);
      setSuccessMsg('本地视频上传成功');
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || '上传视频失败');
    } finally {
      setIsUploading(false);
    }
  };

  // Open gallery selector modal
  const handleOpenGalleryModal = async () => {
    setIsGalleryModalOpen(true);
    setIsLoadingGallery(true);
    try {
      const videos = await apiEditor.getMyVideos();
      setGalleryVideos(videos);
    } catch (err: any) {
      setErrorMsg(err.message || '读取作品库视频失败');
    } finally {
      setIsLoadingGallery(false);
    }
  };

  // Select video from gallery
  const handleSelectFromGallery = (url: string, poster?: string) => {
    setActiveVideoUrl(url);
    setActiveVideoPoster(poster || url.replace(/\.mp4$/i, '.jpg'));
    setIsGalleryModalOpen(false);
    setSelectedGalleryIds([]);
    setSuccessMsg('已载入作品库视频，可直接预览或进行起止点裁切');
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // Clear/remove current active video in trimmer (reset to initial empty state)
  const handleClearActiveVideo = () => {
    if (videoRef.current) {
      try { videoRef.current.pause(); } catch {}
    }
    setIsPlaying(false);
    setActiveVideoUrl('');
    setActiveVideoPoster(null);
    setStartTime(0);
    setEndTime(0);
    setActiveVideoDuration(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Load the first selected video from gallery modal into single clip trimmer
  const handleLoadSelectedToTrimmer = () => {
    if (selectedGalleryIds.length === 0) return;
    const targetItem = galleryVideos.find((v) => selectedGalleryIds.includes(v.id));
    if (targetItem && targetItem.result_url) {
      handleSelectFromGallery(targetItem.result_url, targetItem.result_url.replace(/\.mp4$/i, '.jpg'));
    }
  };

  const handleToggleGallerySelect = (id: string) => {
    setSelectedGalleryIds((prev) => 
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectAllGallery = () => {
    if (selectedGalleryIds.length === galleryVideos.length) {
      setSelectedGalleryIds([]);
    } else {
      setSelectedGalleryIds(galleryVideos.map((v) => v.id));
    }
  };

  const handleBatchAddFromGallery = () => {
    if (selectedGalleryIds.length === 0) return;
    const selectedItems = galleryVideos.filter((v) => selectedGalleryIds.includes(v.id));
    const newClips: EditorClip[] = selectedItems.map((item, idx) => ({
      id: 'clip_' + Date.now().toString(36) + '_' + idx + Math.random().toString(36).slice(2, 5),
      video_url: item.result_url,
      poster_url: item.result_url?.replace(/\.mp4$/i, '.jpg'),
      start_time: 0,
      end_time: 6,
      duration: 6,
      title: item.prompt ? (item.prompt.slice(0, 16) + (item.prompt.length > 16 ? '...' : '')) : `AI片段 #${storyboardClips.length + idx + 1}`
    }));
    setStoryboardClips((prev) => [...prev, ...newClips]);
    setIsGalleryModalOpen(false);
    setSelectedGalleryIds([]);
    setSuccessMsg(`🎉 已成功将 ${newClips.length} 个视频整段加入长视频合成轨道！`);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // Add entire current video in left trimmer to storyboard without trimming
  const handleAddWholeVideoToStoryboard = () => {
    if (!activeVideoUrl) {
      setErrorMsg('请先选择或上传一个视频');
      return;
    }
    const dur = Number((activeVideoDuration || 6).toFixed(2));
    const newClip: EditorClip = {
      id: 'clip_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      video_url: activeVideoUrl,
      poster_url: activeVideoUrl.replace(/\.mp4$/i, '.jpg'),
      start_time: 0,
      end_time: dur,
      duration: dur,
      title: `完整片段 #${storyboardClips.length + 1} (${dur}s)`
    };
    setStoryboardClips((prev) => [...prev, newClip]);
    setSuccessMsg(`已将完整视频片段直接加入合成轨道 (${dur}秒)`);
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // Direct upload local video straight into storyboard track (bypass trimming)
  const handleDirectUploadToStoryboard = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsDirectUploading(true);
    setErrorMsg(null);
    try {
      const res = await apiEditor.upload(file);
      const dur = Number((res.duration || 6).toFixed(2));
      const newClip: EditorClip = {
        id: 'clip_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        video_url: res.url,
        poster_url: res.poster_url || res.url.replace(/\.mp4$/i, '.jpg'),
        start_time: 0,
        end_time: dur,
        duration: dur,
        title: file.name.replace(/\.[^/.]+$/, '').slice(0, 20) || `本地片段 #${storyboardClips.length + 1}`
      };
      setStoryboardClips((prev) => [...prev, newClip]);
      setSuccessMsg(`🎉 本地视频《${newClip.title}》已直接加入合成轨道！`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || '上传视频失败');
    } finally {
      setIsDirectUploading(false);
      if (storyboardUploadInputRef.current) storyboardUploadInputRef.current.value = '';
    }
  };

  // Load a clip from storyboard back into the left trimmer for fine-tuning
  const handleLoadClipToTrimmer = (clip: EditorClip) => {
    setActiveVideoUrl(clip.video_url);
    setActiveVideoDuration(clip.duration || 6);
    setStartTime(clip.start_time || 0);
    setEndTime(clip.end_time || clip.duration || 6);
    setSuccessMsg('已载入左侧工作台进行精确微调');
    setTimeout(() => setSuccessMsg(null), 3000);
  };

  // Trim single segment and add to storyboard
  const handleTrimAndAddClip = async () => {
    if (!activeVideoUrl) {
      setErrorMsg('请先选择或上传一个视频');
      return;
    }
    if (endTime <= startTime) {
      setErrorMsg('裁剪结束时间必须大于开始时间');
      return;
    }

    setIsTrimming(true);
    setErrorMsg(null);
    try {
      const res = await apiEditor.trim({
        video_url: activeVideoUrl,
        start_time: Number(startTime.toFixed(2)),
        end_time: Number(endTime.toFixed(2))
      });

      const newClip: EditorClip = {
        id: res.clip_id,
        video_url: res.url,
        poster_url: res.poster_url,
        start_time: res.start_time,
        end_time: res.end_time,
        duration: res.duration,
        title: `片段 #${storyboardClips.length + 1} (${res.duration}s)`
      };

      setStoryboardClips((prev) => [...prev, newClip]);
      setSuccessMsg(`已成功截取并加入合成轨道 (${res.duration}秒)`);
      setTimeout(() => setSuccessMsg(null), 3000);
    } catch (err: any) {
      setErrorMsg(err.message || '视频截取失败');
    } finally {
      setIsTrimming(false);
    }
  };

  // Storyboard reordering
  const moveClip = (index: number, direction: 'up' | 'down') => {
    const newClips = [...storyboardClips];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= newClips.length) return;
    const temp = newClips[index];
    newClips[index] = newClips[targetIndex];
    newClips[targetIndex] = temp;
    setStoryboardClips(newClips);
  };

  const removeClip = (index: number) => {
    setStoryboardClips((prev) => prev.filter((_, i) => i !== index));
  };

  // Start merging storyboard clips into a long video
  const handleStartMerge = async () => {
    if (storyboardClips.length < 1) {
      setErrorMsg('合成轨道中至少需要添加 1 个视频片段');
      return;
    }

    setIsMerging(true);
    setErrorMsg(null);
    setMergeElapsed(0);

    try {
      const clipsPayload = storyboardClips.map((c) => ({
        video_url: c.video_url,
        start_time: 0,
        end_time: c.duration,
        title: c.title
      }));

      const res = await apiEditor.merge({
        clips: clipsPayload,
        aspect_ratio: aspectRatio,
        title: mergeTitle.trim() || `剪辑合成长视频 (${storyboardClips.length}片段)`
      });

      setCurrentMergeTask({
        id: res.task_id,
        type: 'video',
        model: '剪辑合成工坊',
        prompt: mergeTitle,
        status: 'processing',
        progress: 15,
        created_at: new Date().toISOString()
      });

      // Start polling
      const startTimeStamp = Date.now();
      const interval = setInterval(async () => {
        setMergeElapsed(Math.floor((Date.now() - startTimeStamp) / 1000));
        try {
          const updated = await apiEditor.getTask(res.task_id);
          setCurrentMergeTask(updated);
          if (updated.status === 'completed' || updated.status === 'failed') {
            clearInterval(interval);
            setIsMerging(false);
            if (updated.status === 'completed') {
              setSuccessMsg('🎉 恭喜！长视频合成完毕，已自动收录至作品画廊！');
              if (onRefreshUser) onRefreshUser();
            } else {
              setErrorMsg(updated.error_message || '长视频合成未成功');
            }
          }
        } catch {
          // ignore transient poll error
        }
      }, 2000);
      mergePollTimer.current = interval;

    } catch (err: any) {
      setIsMerging(false);
      setErrorMsg(err.message || '提交视频合成任务失败');
    }
  };

  useEffect(() => {
    return () => {
      if (mergePollTimer.current) clearInterval(mergePollTimer.current);
    };
  }, []);

  const totalStoryboardDuration = storyboardClips.reduce((acc, c) => acc + c.duration, 0);

  return (
    <div className="space-y-6 max-w-7xl mx-auto py-1 sm:py-4">
      {/* Top Header Bar */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl border border-white/5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-brand-500/20 text-white">
            <Scissors className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-white tracking-wide">视频剪辑与拼接工坊</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              截取单个视频精彩运镜片段，智能规整画幅与音视频轨，一键拼接为完整长视频
            </p>
          </div>
        </div>

        {/* Hidden File Input for Video Upload */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleUploadVideo}
          accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
          className="hidden"
        />
      </div>

      {/* Notification Alerts */}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center justify-between animate-in fade-in">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Editing Workbench: 2-column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* ================= LEFT COLUMN: VIDEO TRIMMER (6 cols) ================= */}
        <div className="lg:col-span-6 space-y-4">
          <div className="glass-panel rounded-2xl p-4 sm:p-5 shadow-xl border border-white/5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <Scissors className="w-4 h-4 text-brand-400" />
                <h2 className="text-sm font-bold text-white">单视频精确裁切工作台</h2>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                  {activeVideoUrl ? `${activeVideoDuration.toFixed(1)}s 原片` : '未载入视频'}
                </span>
                {activeVideoUrl && (
                  <button
                    type="button"
                    onClick={handleClearActiveVideo}
                    className="p-1 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors flex items-center gap-0.5 text-xs"
                    title="取消/更换视频"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span className="text-[10px] hidden sm:inline">更换</span>
                  </button>
                )}
              </div>
            </div>

            {/* Video Player or Empty Workspace Display */}
            {activeVideoUrl ? (
              <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-black/90 border border-white/10 flex items-center justify-center group">
                <video
                  ref={videoRef}
                  key={activeVideoUrl}
                  src={activeVideoUrl ? `${activeVideoUrl}#t=0.001` : undefined}
                  poster={activeVideoPoster || (activeVideoUrl ? activeVideoUrl.replace(/\.mp4$/i, '.jpg') : undefined)}
                  preload="auto"
                  playsInline
                  onTimeUpdate={handleTimeUpdate}
                  onLoadedMetadata={handleLoadedMetadata}
                  onEnded={() => setIsPlaying(false)}
                  className="w-full h-full object-contain"
                />
                {/* Cancel / Remove Video Overlay Button */}
                <button
                  type="button"
                  onClick={handleClearActiveVideo}
                  className="absolute top-2.5 right-2.5 z-20 p-1.5 rounded-xl bg-black/60 hover:bg-red-600/80 text-white backdrop-blur-md border border-white/20 transition-all shadow-lg hover:scale-105"
                  title="移除当前视频以更换新视频"
                >
                  <X className="w-4 h-4" />
                </button>
                {/* Overlay Play/Pause Button */}
                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/35 transition-all"
                >
                  <div className={`w-12 h-12 rounded-full bg-brand-600/90 text-white flex items-center justify-center shadow-xl transition-all hover:scale-110 ${isPlaying ? 'opacity-0 hover:opacity-100' : 'opacity-90'}`}>
                    {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
                  </div>
                </button>
              </div>
            ) : (
              <div className="aspect-video w-full rounded-xl border border-dashed border-white/10 bg-slate-900/30 flex flex-col items-center justify-center p-6 text-center space-y-3.5">
                <div className="w-12 h-12 rounded-2xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 shadow-sm">
                  <Film className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-300">裁切工作台暂无视频</div>
                  <div className="text-[11px] text-slate-400 mt-1 max-w-xs">
                    请点击下方按钮从作品库选入或本地上传视频，即可在此精确裁切
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleOpenGalleryModal}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-white/10 transition-all hover:scale-[1.02]"
                  >
                    <FolderHeart className="w-3.5 h-3.5 text-brand-400" />
                    <span>从作品库选入</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-white/10 transition-all hover:scale-[1.02]"
                  >
                    <Upload className="w-3.5 h-3.5 text-indigo-400" />
                    <span>本地上传视频</span>
                  </button>
                </div>
              </div>
            )}

            {/* Trimming Timeline & Action Controls */}
            <div className="space-y-3 pt-2 border-t border-white/5">
              {/* Row 1: Range & Timeline */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <label className="font-semibold text-slate-300">裁切起止区间</label>
                  {activeVideoUrl ? (
                    <span className="text-xs text-amber-300 font-semibold font-mono">
                      截出时长: {Math.max(0, endTime - startTime).toFixed(1)} 秒
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 font-mono">0.0s ~ 0.0s (0.0s)</span>
                  )}
                </div>

                {activeVideoUrl ? (
                  <div className="bg-slate-900/90 rounded-xl p-3 border border-white/5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <span>当前区间:</span>
                        <strong className="text-brand-300 font-mono">{startTime.toFixed(1)}s</strong>
                        <span className="text-slate-500">~</span>
                        <strong className="text-brand-300 font-mono">{endTime.toFixed(1)}s</strong>
                      </span>
                    </div>

                    {/* Dual Range Sliders */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>起点 (Start)</span>
                          <span className="font-mono text-slate-200">{startTime.toFixed(1)}s</span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max={Math.max(0.1, activeVideoDuration - 0.2)}
                          step="0.1"
                          value={startTime}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            setStartTime(val);
                            if (val >= endTime) setEndTime(Math.min(activeVideoDuration, val + 1));
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="w-full accent-brand-500 bg-slate-800 rounded-lg cursor-pointer h-1.5"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>终点 (End)</span>
                          <span className="font-mono text-slate-200">{endTime.toFixed(1)}s</span>
                        </div>
                        <input
                          type="range"
                          min={startTime + 0.2}
                          max={Math.max(0.2, activeVideoDuration)}
                          step="0.1"
                          value={endTime}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            setEndTime(val);
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="w-full accent-indigo-500 bg-slate-800 rounded-lg cursor-pointer h-1.5"
                        />
                      </div>
                    </div>

                    {/* Micro Stepping Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500 text-[10px]">起点:</span>
                        <button
                          type="button"
                          onClick={() => {
                            const val = Math.max(0, startTime - 0.2);
                            setStartTime(val);
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono text-[10px]"
                        >
                          -0.2s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const val = Math.min(endTime - 0.2, startTime + 0.2);
                            setStartTime(val);
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono text-[10px]"
                        >
                          +0.2s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (videoRef.current) {
                              const cur = videoRef.current.currentTime;
                              if (cur < endTime) setStartTime(Number(cur.toFixed(1)));
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-brand-500/20 hover:bg-brand-500/30 text-brand-300 text-[10px]"
                        >
                          定为起点
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500 text-[10px]">终点:</span>
                        <button
                          type="button"
                          onClick={() => {
                            const val = Math.max(startTime + 0.2, endTime - 0.2);
                            setEndTime(val);
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono text-[10px]"
                        >
                          -0.2s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const val = Math.min(activeVideoDuration, endTime + 0.2);
                            setEndTime(val);
                            if (videoRef.current) videoRef.current.currentTime = val;
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono text-[10px]"
                        >
                          +0.2s
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (videoRef.current) {
                              const cur = videoRef.current.currentTime;
                              if (cur > startTime) setEndTime(Number(cur.toFixed(1)));
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 text-[10px]"
                        >
                          定为终点
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-900/60 rounded-xl p-3 border border-white/5 space-y-2 opacity-60">
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>毫秒级精准滑轨待载入</span>
                      <span className="font-mono">0.0s ~ 0.0s</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 pt-0.5">
                      <div className="h-1.5 bg-slate-800/80 rounded-lg w-full" />
                      <div className="h-1.5 bg-slate-800/80 rounded-lg w-full" />
                    </div>
                    <div className="text-[10px] text-slate-500 text-center pt-1">
                      载入视频后将自动激活时间轴起止滑块与 ±0.2s 精确微调
                    </div>
                  </div>
                )}
              </div>

              {/* Row 2: Secondary Action Controls */}
              {/* Row 2: Secondary Action Controls (when video is loaded) */}
              {activeVideoUrl && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-300">
                    片段预览与快速入轨
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handlePlayRange}
                      className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 border border-white/5 transition-all"
                    >
                      <Play className="w-3.5 h-3.5 text-brand-400" />
                      <span>预览所选区间</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAddWholeVideoToStoryboard}
                      disabled={isTrimming}
                      className="py-2 px-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-200 hover:text-white border border-indigo-500/40 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all hover:scale-[1.01]"
                      title="直接将当前完整视频整段加入长视频合成轨道"
                    >
                      <Plus className="w-3.5 h-3.5 text-indigo-400" />
                      <span>整段免剪入轨</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Row 3: Primary CTA Button */}
              {activeVideoUrl ? (
                <button
                  type="button"
                  onClick={handleTrimAndAddClip}
                  disabled={isTrimming}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-brand-500/20 transition-all hover:scale-[1.01]"
                >
                  {isTrimming ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>正在快速截取入轨...</span>
                    </>
                  ) : (
                    <>
                      <Scissors className="w-3.5 h-3.5 text-amber-300" />
                      <span>裁切并加入合成轨道</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  disabled
                  className="w-full py-2.5 rounded-xl bg-slate-800/60 border border-white/5 text-slate-500 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed"
                >
                  <Scissors className="w-3.5 h-3.5 text-slate-600" />
                  <span>载入视频后即可裁切入轨</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ================= RIGHT COLUMN: STORYBOARD & MERGE (6 cols) ================= */}
        <div className="lg:col-span-6 space-y-4">
          <div className="glass-panel rounded-2xl p-4 sm:p-5 shadow-xl border border-white/5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-400" />
                <h2 className="text-sm font-bold text-white">长视频合成轨道 (Storyboard)</h2>
              </div>
              <div className="flex items-center gap-2">
                {storyboardClips.length > 0 && (
                  <div className="flex items-center gap-1.5 mr-1">
                    <button
                      type="button"
                      onClick={handleOpenGalleryModal}
                      className="px-2 py-1 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300 text-[11px] font-medium border border-indigo-500/30 transition-all flex items-center gap-1"
                    >
                      <FolderHeart className="w-3 h-3" />
                      <span>选入</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => storyboardUploadInputRef.current?.click()}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium border border-white/10 transition-all flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" />
                      <span>上传</span>
                    </button>
                  </div>
                )}
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                  {storyboardClips.length} 个片段
                </span>
              </div>
            </div>

            {/* Clips List in Timeline */}
            {storyboardClips.length > 0 ? (
              <div className="space-y-3">
                <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {storyboardClips.map((clip, idx) => (
                    <div
                      key={clip.id + idx}
                      className="p-2.5 rounded-xl bg-slate-900/80 border border-white/5 hover:border-white/15 transition-all flex items-center justify-between gap-3 group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-5 h-5 rounded-md bg-brand-500/20 text-brand-300 font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </div>

                        {/* Poster or Video thumbnail */}
                        <div className="w-16 h-10 rounded-lg bg-black overflow-hidden relative shrink-0 border border-white/10">
                          {clip.poster_url ? (
                            <img src={clip.poster_url} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <video src={clip.video_url} className="w-full h-full object-cover" />
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewClipUrl(clip.video_url)}
                            className="absolute inset-0 bg-black/40 hover:bg-black/20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <Play className="w-3.5 h-3.5 text-white fill-current" />
                          </button>
                        </div>

                        {/* Title & Timing Info */}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-200 truncate" title={clip.title}>
                            {clip.title || `片段 #${idx + 1}`}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1.5 mt-0.5">
                            {clip.start_time === 0 && clip.end_time === clip.duration ? (
                              <span className="text-emerald-400 font-medium">整段完整入轨 · {clip.duration}s</span>
                            ) : (
                              <span>截取: {clip.start_time.toFixed(1)}s ~ {clip.end_time.toFixed(1)}s ({clip.duration}s)</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Order, Edit & Remove Controls */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadClipToTrimmer(clip)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-brand-300 hover:bg-white/5 border border-white/5 transition-colors"
                          title="送至左侧工作台微调裁切"
                        >
                          <Scissors className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveClip(idx, 'up')}
                          className={`p-1.5 rounded-lg border transition-all ${
                            idx === 0
                              ? 'text-slate-700 border-transparent cursor-not-allowed'
                              : 'text-slate-400 hover:text-white hover:bg-white/5 border-white/5'
                          }`}
                          title="上移此片段"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={idx === storyboardClips.length - 1}
                          onClick={() => moveClip(idx, 'down')}
                          className={`p-1.5 rounded-lg border transition-all ${
                            idx === storyboardClips.length - 1
                              ? 'text-slate-700 border-transparent cursor-not-allowed'
                              : 'text-slate-400 hover:text-white hover:bg-white/5 border-white/5'
                          }`}
                          title="下移此片段"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => removeClip(idx)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors ml-1"
                          title="移除此片段"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Additional Action Buttons for Mobile & Desktop */}
                <div className="flex items-center gap-2 pt-1 border-t border-white/5">
                  <button
                    type="button"
                    onClick={handleOpenGalleryModal}
                    className="flex-1 py-2 px-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98]"
                  >
                    <FolderHeart className="w-3.5 h-3.5 text-indigo-400" />
                    <span>继续从作品库选入</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => storyboardUploadInputRef.current?.click()}
                    className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-white/10 text-xs font-semibold flex items-center justify-center gap-1.5 transition-all active:scale-[0.98]"
                  >
                    <Upload className="w-3.5 h-3.5 text-slate-400" />
                    <span>继续本地上传</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="aspect-video w-full rounded-xl border border-dashed border-white/10 bg-slate-900/30 flex flex-col items-center justify-center p-6 text-center space-y-3.5">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mx-auto text-indigo-400 shadow-sm">
                  <Clapperboard className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-300">合成轨道暂无片段</div>
                  <div className="text-[11px] text-slate-400 mt-1 max-w-xs">
                    6秒短视频通常无需剪切，可在此批量添加或由左侧裁切加入
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleOpenGalleryModal}
                    className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-brand-600 hover:from-indigo-500 hover:to-brand-500 text-white text-xs font-medium flex items-center gap-1.5 shadow-md shadow-indigo-500/20 transition-all hover:scale-[1.02]"
                  >
                    <FolderHeart className="w-3.5 h-3.5 text-indigo-200" />
                    <span>批量选入</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => storyboardUploadInputRef.current?.click()}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-white/10 transition-all hover:scale-[1.02]"
                  >
                    <Upload className="w-3.5 h-3.5 text-slate-400" />
                    <span>本地直传</span>
                  </button>
                </div>
              </div>
            )}

            {/* Total Duration & Summary */}
            {storyboardClips.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-900/60 border border-white/5 flex items-center justify-between text-xs">
                <span className="text-slate-400">预计合成后总时长:</span>
                <span className="font-mono font-bold text-amber-300">
                  约 {totalStoryboardDuration.toFixed(1)} 秒 ({storyboardClips.length} 个片段)
                </span>
              </div>
            )}

            {/* Merge Config: Title & Submit */}
            <div className="space-y-3 pt-2 border-t border-white/5">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300">长视频名称 (可选)</label>
                <input
                  type="text"
                  value={mergeTitle}
                  onChange={(e) => setMergeTitle(e.target.value)}
                  placeholder="例如: 赛博朋克雨夜镜头合辑"
                  className="w-full bg-slate-900/90 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-brand-500"
                />
              </div>

              {/* Merge Button or Status */}
              {isMerging && currentMergeTask ? (
                <div className="space-y-3 pt-2">
                  <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-xs space-y-2.5">
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-2">
                        <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                        <span>正在执行规格统一与长视频合成...</span>
                      </span>
                      <span className="font-mono text-indigo-200">{currentMergeTask.progress}%</span>
                    </div>

                    <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-brand-500 to-indigo-500 h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(5, currentMergeTask.progress)}%` }}
                      />
                    </div>

                    <div className="text-[11px] text-slate-400 flex items-center justify-between">
                      <span>已耗时: {mergeElapsed} 秒</span>
                      <span>通常需 5~15 秒完成</span>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleStartMerge}
                  disabled={storyboardClips.length < 1}
                  className={`w-full py-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-lg ${
                    storyboardClips.length < 1
                      ? 'bg-slate-800 text-slate-600 cursor-not-allowed border border-white/5'
                      : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30 hover:shadow-emerald-500/50 hover:scale-[1.01]'
                  }`}
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>一键合成为长视频 (免费)</span>
                </button>
              )}
            </div>

            {/* Completed Result Display */}
            {currentMergeTask?.status === 'completed' && currentMergeTask.result_url && (
              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-emerald-500/40 space-y-3 mt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>长视频合成成功</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (onNavigateToGallery) onNavigateToGallery();
                    }}
                    className="text-[11px] text-brand-300 hover:underline flex items-center gap-0.5"
                  >
                    <span>去作品画廊查看</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-black border border-white/10">
                  <video
                    src={currentMergeTask.result_url}
                    controls
                    autoPlay
                    playsInline
                    className="w-full h-full object-contain"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => downloadMedia(currentMergeTask.result_url!, `suberguo_long_${currentMergeTask.id}.mp4`)}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md"
                >
                  <Download className="w-4 h-4" />
                  <span>下载完整长视频 MP4</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hidden file input for direct storyboard upload */}
      <input
        type="file"
        ref={storyboardUploadInputRef}
        onChange={handleDirectUploadToStoryboard}
        accept="video/mp4,video/quicktime,video/webm"
        className="hidden"
      />

      {/* ================= GALLERY SELECT MODAL (BATCH SUPPORT) ================= */}
      {isGalleryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in">
          <div className="bg-[#0f172a] border border-white/15 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 border-b border-white/10 flex items-center justify-between bg-slate-900/90">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                  <FolderHeart className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">从作品库批量选入视频</h3>
                  <p className="text-[11px] text-slate-400">勾选多个6秒视频，无需裁切，一键直接整段排入长视频合成轨道</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {galleryVideos.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectAllGallery}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-white/10 transition-colors"
                  >
                    {selectedGalleryIds.length === galleryVideos.length ? '取消全选' : '全选'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsGalleryModalOpen(false);
                    setSelectedGalleryIds([]);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-4 flex-1 overflow-y-auto">
              {isLoadingGallery ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                  <RefreshCw className="w-7 h-7 animate-spin text-brand-400" />
                  <span>正在加载作品库中的视频...</span>
                </div>
              ) : galleryVideos.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
                  {galleryVideos.map((item) => {
                    const isSelected = selectedGalleryIds.includes(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={() => handleToggleGallerySelect(item.id)}
                        className={`group cursor-pointer rounded-xl overflow-hidden border transition-all flex flex-col relative select-none ${
                          isSelected
                            ? 'bg-indigo-950/40 border-indigo-500 ring-2 ring-indigo-500/50 shadow-lg shadow-indigo-500/20'
                            : 'bg-slate-900/80 border-white/10 hover:border-white/25'
                        }`}
                      >
                        {/* Checkbox badge */}
                        <div className="absolute top-2 left-2 z-10">
                          <div
                            className={`w-5 h-5 rounded-md flex items-center justify-center transition-all ${
                              isSelected
                                ? 'bg-indigo-600 text-white shadow-md'
                                : 'bg-black/60 border border-white/40 text-transparent group-hover:border-white'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </div>
                        </div>

                        {/* Thumbnail */}
                        <div className="relative aspect-video w-full bg-black">
                          <video
                            src={item.result_url}
                            poster={item.result_url?.replace(/\.mp4$/i, '.jpg')}
                            muted
                            playsInline
                            className="w-full h-full object-cover pointer-events-none"
                          />
                          <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-slate-300">
                            6.0s
                          </div>
                        </div>

                        {/* Title / Prompt */}
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                          <div className="text-xs text-slate-200 font-medium line-clamp-2 leading-tight" title={item.prompt}>
                            {item.prompt || 'AI 视频作品'}
                          </div>

                          <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-white/5">
                            <span>{item.created_at?.slice(5, 16) || '刚刚'}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectFromGallery(item.result_url, item.result_url?.replace(/\.mp4$/i, '.jpg'));
                              }}
                              className="text-brand-400 hover:text-brand-300 hover:underline font-semibold"
                            >
                              载入单片裁切
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-16 text-center text-slate-500 text-xs">
                  暂未在作品库中找到已生成的视频，您可以先在“做视频”工坊生成或使用本地上传
                </div>
              )}
            </div>

            {/* Modal Footer with Batch Actions */}
            <div className="p-3.5 sm:p-4 border-t border-white/10 bg-slate-900/90 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="text-xs text-slate-300 flex items-center gap-2">
                <span>已选中:</span>
                <span className="font-bold text-indigo-400 font-mono text-sm">{selectedGalleryIds.length}</span>
                <span>个视频片段</span>
                {selectedGalleryIds.length > 0 && (
                  <span className="text-slate-500 text-[11px]">
                    (合成后约 {selectedGalleryIds.length * 6} 秒)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleLoadSelectedToTrimmer}
                  disabled={selectedGalleryIds.length === 0}
                  className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 border ${
                    selectedGalleryIds.length === 0
                      ? 'bg-slate-800/60 text-slate-500 border-white/5 cursor-not-allowed'
                      : 'bg-slate-800 hover:bg-slate-700 text-brand-300 hover:text-white border-brand-500/30 hover:border-brand-500/60 active:scale-95'
                  }`}
                  title={selectedGalleryIds.length === 0 ? '请先在上方勾选一个视频' : '将已勾选视频载入左侧单片裁切工作台'}
                >
                  <Scissors className="w-3.5 h-3.5 text-brand-400" />
                  <span>载入单片裁切</span>
                </button>
                <button
                  type="button"
                  onClick={handleBatchAddFromGallery}
                  disabled={selectedGalleryIds.length === 0}
                  className={`flex-1 sm:flex-initial px-5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-lg ${
                    selectedGalleryIds.length === 0
                      ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-white/5'
                      : 'bg-gradient-to-r from-indigo-600 to-brand-600 hover:from-indigo-500 hover:to-brand-500 text-white shadow-indigo-600/30 hover:scale-[1.02]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>一键批量加入合成轨道 ({selectedGalleryIds.length})</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= CLIP PREVIEW MODAL ================= */}
      {previewClipUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-white/15 rounded-2xl w-full max-w-lg p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">片段快速播放</span>
              <button
                type="button"
                onClick={() => setPreviewClipUrl(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-black">
              <video src={previewClipUrl} controls autoPlay playsInline className="w-full h-full object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VideoEditor;
