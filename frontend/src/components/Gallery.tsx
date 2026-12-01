import React, { useState, useEffect } from 'react';
import { 
  FolderHeart, Image as ImageIcon, Video, Trash2, 
  Download, Copy, Maximize2, X, RefreshCw, Film, Play, CheckCircle2,
  CheckSquare, Check, Archive, ChevronDown, Layers
} from 'lucide-react';
import { apiGallery, downloadMedia } from '../api';
import { TaskItem } from '../types';

interface GalleryProps {
  onSendToVideo?: (imageUrl: string, prompt: string) => void;
  isActive?: boolean;
  isAdmin?: boolean;
}

export const Gallery: React.FC<GalleryProps> = ({ onSendToVideo, isActive, isAdmin }) => {
  const [filterType, setFilterType] = useState<string>('all');
  const [items, setItems] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [activeMedia, setActiveMedia] = useState<TaskItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Batch management state
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchProcessText, setBatchProcessText] = useState('');
  const [showBatchDownloadMenu, setShowBatchDownloadMenu] = useState(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 5000);
  };

  const loadGallery = async () => {
    setLoading(true);
    setPage(1);
    setSelectedIds(new Set());
    try {
      const type = filterType === 'all' ? undefined : filterType;
      const res = await apiGallery.getGallery(type, 1, 50);
      setItems(res.items);
      setTotal(res.total);
    } catch (e) {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const type = filterType === 'all' ? undefined : filterType;
      const res = await apiGallery.getGallery(type, nextPage, 50);
      setItems((prev) => [...prev, ...res.items]);
      setPage(nextPage);
      setTotal(res.total);
    } catch (e) {
      // ignore
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (isActive !== false) {
      loadGallery();
    }
  }, [filterType, isActive]);

  const toggleSelect = (taskId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const isAllSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));

  const handleToggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      const next = new Set(selectedIds);
      items.forEach((i) => next.add(i.id));
      setSelectedIds(next);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0 || batchProcessing) return;
    const count = selectedIds.size;
    if (!confirm(`确定要永久删除选中的 ${count} 件作品吗？此操作不可恢复！`)) {
      return;
    }
    setBatchProcessing(true);
    setBatchProcessText(`正在删除 ${count} 件作品...`);
    try {
      const ids = Array.from(selectedIds);
      await apiGallery.batchDelete(ids);
      setItems((prev) => prev.filter((i) => !selectedIds.has(i.id)));
      setTotal((prev) => Math.max(0, prev - count));
      if (activeMedia && selectedIds.has(activeMedia.id)) {
        setActiveMedia(null);
      }
      setSelectedIds(new Set());
      showToast(`已成功删除 ${count} 件作品！`);
    } catch (err: any) {
      alert(err.message || '批量删除失败');
    } finally {
      setBatchProcessing(false);
      setBatchProcessText('');
    }
  };

  const handleBatchDownloadZip = async () => {
    if (selectedIds.size === 0 || batchProcessing) return;
    const count = selectedIds.size;
    setBatchProcessing(true);
    setBatchProcessText(`正在打包 ${count} 件作品为 ZIP...`);
    showToast(`正在为您秒级打包 ${count} 件作品为 ZIP 压缩包，请稍候...`);
    try {
      await apiGallery.batchDownloadZip(Array.from(selectedIds));
      showToast('作品 ZIP 压缩包已生成并开始下载！');
    } catch (err: any) {
      alert(err.message || '打包下载失败');
    } finally {
      setBatchProcessing(false);
      setBatchProcessText('');
    }
  };

  const handleBatchDownloadSequential = async () => {
    const selectedItems = items.filter((i) => selectedIds.has(i.id));
    if (selectedItems.length === 0 || batchProcessing) return;
    setBatchProcessing(true);
    setBatchProcessText(`准备逐个下载 ${selectedItems.length} 件作品...`);
    showToast(`开始逐个下载选中的 ${selectedItems.length} 件作品...`);
    try {
      for (let idx = 0; idx < selectedItems.length; idx++) {
        const it = selectedItems[idx];
        if (it.result_url) {
          setBatchProcessText(`正在下载第 ${idx + 1}/${selectedItems.length} 件...`);
          downloadMedia(
            it.result_url,
            `suberguo_${it.id}.${it.type === 'video' ? 'mp4' : 'png'}`,
            showToast
          );
          await new Promise((r) => setTimeout(r, 450));
        }
      }
    } finally {
      setBatchProcessing(false);
      setBatchProcessText('');
    }
  };

  const handleDelete = async (taskId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('确定要删除这件作品吗？')) return;
    try {
      await apiGallery.deleteItem(taskId);
      setItems((prev) => prev.filter((i) => i.id !== taskId));
      setTotal((prev) => Math.max(0, prev - 1));
      if (activeMedia?.id === taskId) setActiveMedia(null);
      if (selectedIds.has(taskId)) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
      }
    } catch (err: any) {
      alert(err.message || '删除失败');
    }
  };

  const handleCopy = (prompt: string, taskId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(prompt);
    setCopiedId(taskId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="max-w-7xl mx-auto py-1 sm:py-4 space-y-4 sm:space-y-6 relative">
      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-[100] max-w-[92vw] sm:max-w-md px-4 py-3 rounded-2xl bg-slate-900/95 border border-brand-500/50 text-white text-xs sm:text-sm shadow-2xl backdrop-blur-xl flex items-center gap-2.5 animate-in fade-in slide-in-from-top-4">
          <CheckCircle2 className="w-5 h-5 text-brand-400 shrink-0" />
          <span className="leading-snug">{toastMsg}</span>
        </div>
      )}

      {/* Header & Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 glass-panel rounded-xl sm:rounded-2xl p-3.5 sm:p-5 shadow-xl">
        <div className="flex items-center gap-2.5">
          <FolderHeart className="w-4 h-4 sm:w-5 sm:h-5 text-brand-400" />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-white tracking-wide">作品历史画廊</h2>
              {total > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-brand-500/20 border border-brand-500/30 text-brand-300 font-medium">
                  共 {total} 件作品
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">已生成的图片与视频已持久化保存，随时回顾与下载</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-start gap-1.5 sm:gap-2 bg-slate-900/80 p-1.5 rounded-xl border border-white/5">
          {/* Batch Mode Toggle */}
          <button
            onClick={() => {
              if (isBatchMode) {
                setIsBatchMode(false);
                setSelectedIds(new Set());
              } else {
                setIsBatchMode(true);
              }
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              isBatchMode || selectedIds.size > 0
                ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30 ring-1 ring-brand-400 font-semibold'
                : 'text-slate-300 hover:text-white hover:bg-white/5 border border-white/10'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>{isBatchMode ? '退出批量' : '批量管理'}</span>
          </button>

          <div className="h-4 w-px bg-white/10 mx-0.5 hidden sm:block" />

          {/* Type Filters */}
          <button
            onClick={() => setFilterType('all')}
            className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              filterType === 'all' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            全部
          </button>
          <button
            onClick={() => setFilterType('image')}
            className={`flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              filterType === 'image' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>图片</span>
          </button>
          <button
            onClick={() => setFilterType('video')}
            className={`flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              filterType === 'video' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>视频</span>
          </button>
          <button
            onClick={loadGallery}
            className="p-1.5 rounded-lg text-slate-400 hover:text-brand-300 transition-colors ml-0.5 sm:ml-1 shrink-0"
            title="刷新画廊"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Sticky Batch Operations Action Bar */}
      {(isBatchMode || selectedIds.size > 0) && (
        <div className="sticky top-14 sm:top-16 z-30 glass-panel rounded-xl sm:rounded-2xl p-3 sm:p-4 border border-brand-500/40 bg-slate-900/95 backdrop-blur-xl shadow-2xl flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2">
          {/* Left: Select All & Counter */}
          <div className="flex items-center gap-3">
            <button
              onClick={handleToggleSelectAll}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 transition-colors"
            >
              <div
                className={`w-4 h-4 rounded flex items-center justify-center transition-all ${
                  isAllSelected
                    ? 'bg-brand-500 text-white'
                    : selectedIds.size > 0
                    ? 'bg-brand-500/50 text-white'
                    : 'border border-slate-400'
                }`}
              >
                {isAllSelected && <Check className="w-3 h-3 stroke-[3]" />}
                {!isAllSelected && selectedIds.size > 0 && <span className="w-2 h-0.5 bg-white rounded-full" />}
              </div>
              <span>{isAllSelected ? '取消全选' : `全选当前 (${items.length})`}</span>
            </button>

            <span className="text-xs text-brand-300 font-medium bg-brand-500/10 border border-brand-500/20 px-2.5 py-1 rounded-lg">
              已勾选 <strong className="text-white text-sm mx-0.5">{selectedIds.size}</strong> 件作品
            </span>

            {batchProcessing && (
              <span className="flex items-center gap-1.5 text-xs text-brand-400 animate-pulse">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>{batchProcessText || '正在处理中...'}</span>
              </span>
            )}
          </div>

          {/* Right: Actions */}
          <div className="flex items-center gap-2 ml-auto">
            {/* Batch Download Dropdown */}
            <div className="relative">
              <div className="flex items-center rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold shadow-md shadow-brand-600/30 transition-all">
                <button
                  type="button"
                  onClick={handleBatchDownloadZip}
                  disabled={selectedIds.size === 0 || batchProcessing}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                  title="打包下载选中的作品 (ZIP 格式)"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>批量下载 (ZIP)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBatchDownloadMenu((prev) => !prev)}
                  disabled={selectedIds.size === 0 || batchProcessing}
                  className="px-1.5 py-1.5 border-l border-white/20 hover:bg-white/10 rounded-r-xl disabled:opacity-50 disabled:cursor-not-allowed"
                  title="更多下载方式"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              {showBatchDownloadMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-slate-900 border border-white/10 shadow-2xl py-1.5 z-40 text-xs animate-in fade-in">
                  <button
                    type="button"
                    onClick={() => {
                      setShowBatchDownloadMenu(false);
                      handleBatchDownloadZip();
                    }}
                    className="w-full px-3 py-2 text-left text-slate-200 hover:bg-brand-600/20 hover:text-brand-300 flex items-center gap-2"
                  >
                    <Archive className="w-3.5 h-3.5 text-brand-400" />
                    <div>
                      <div className="font-medium">打包为 ZIP 下载 (推荐)</div>
                      <div className="text-[10px] text-slate-400">单文件秒级导出，不弹多窗口</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBatchDownloadMenu(false);
                      handleBatchDownloadSequential();
                    }}
                    className="w-full px-3 py-2 text-left text-slate-200 hover:bg-brand-600/20 hover:text-brand-300 flex items-center gap-2 border-t border-white/5"
                  >
                    <Download className="w-3.5 h-3.5 text-indigo-400" />
                    <div>
                      <div className="font-medium">逐个下载保存</div>
                      <div className="text-[10px] text-slate-400">单张/单条依次下载到相册/本地</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Batch Delete */}
            <button
              type="button"
              onClick={handleBatchDelete}
              disabled={selectedIds.size === 0 || batchProcessing}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white text-xs font-semibold shadow-md shadow-red-600/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>批量删除 {selectedIds.size > 0 ? `(${selectedIds.size})` : ''}</span>
            </button>

            {/* Cancel Batch Mode */}
            <button
              type="button"
              onClick={() => {
                setIsBatchMode(false);
                setSelectedIds(new Set());
              }}
              className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors ml-1"
              title="退出批量管理"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Media Grid */}
      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-500">
          <RefreshCw className="w-8 h-8 animate-spin text-brand-500" />
          <div className="text-sm">正在加载作品画廊...</div>
        </div>
      ) : items.length === 0 ? (
        <div className="py-24 text-center glass-panel rounded-xl sm:rounded-2xl space-y-3">
          <FolderHeart className="w-12 h-12 text-slate-600 mx-auto" />
          <div className="text-base font-bold text-slate-300">画廊中暂无作品</div>
          <p className="text-xs text-slate-500">前往图片工坊或视频工坊开启您的 AI 视觉创作吧</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-4">
            {items.map((item) => {
              const isSelected = selectedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (isBatchMode) {
                      toggleSelect(item.id);
                    } else {
                      setActiveMedia(item);
                    }
                  }}
                  className={`glass-card rounded-xl overflow-hidden group cursor-pointer relative flex flex-col justify-between transition-all hover:scale-[1.02] ${
                    isSelected
                      ? 'ring-2 ring-brand-500 shadow-xl shadow-brand-500/20 bg-brand-950/20'
                      : 'hover:shadow-xl hover:shadow-brand-500/10'
                  }`}
                >
                  {/* Thumbnail Container */}
                  <div className="relative aspect-square w-full bg-slate-950 overflow-hidden">
                    {item.type === 'video' ? (
                      <div className="w-full h-full relative">
                        <video
                          src={`${item.result_url}#t=0.001`}
                          poster={item.result_url?.replace(/\.mp4$/i, '.jpg')}
                          className="w-full h-full object-cover pointer-events-none"
                          muted
                          playsInline
                          autoPlay
                          preload="auto"
                        />
                        {/* Play Badge Overlay */}
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/45 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white/90 shadow-lg group-hover:scale-110 transition-transform">
                            <Play className="w-4 h-4 fill-white/85 translate-x-0.5" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <img
                        src={item.result_url}
                        alt={item.prompt}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    )}

                    {/* Type Badge */}
                    <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-sm text-[10px] font-semibold text-white flex items-center gap-1 border border-white/10 z-10 pointer-events-none">
                      {item.type === 'video' ? (
                        <>
                          <Video className="w-3 h-3 text-indigo-400" />
                          <span>视频</span>
                        </>
                      ) : (
                        <>
                          <ImageIcon className="w-3 h-3 text-brand-400" />
                          <span>图片</span>
                        </>
                      )}
                    </div>

                    {/* Selection Checkbox (Top-right) */}
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isBatchMode) setIsBatchMode(true);
                        toggleSelect(item.id);
                      }}
                      className={`absolute top-2 right-2 z-20 w-6 h-6 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-brand-500 text-white ring-2 ring-white shadow-lg scale-105'
                          : isBatchMode
                          ? 'bg-black/60 border-2 border-white/70 text-transparent hover:border-white hover:bg-black/80'
                          : 'opacity-0 group-hover:opacity-100 bg-black/60 border-2 border-white/70 text-transparent hover:border-white hover:bg-black/80'
                      }`}
                      title={isSelected ? '取消勾选' : '勾选作品'}
                    >
                      <Check className={`w-3.5 h-3.5 stroke-[3] ${isSelected ? 'opacity-100' : 'opacity-0'}`} />
                    </div>

                    {/* Hover Action Overlay (Disabled when in batch mode to prevent mis-clicks) */}
                    {!isBatchMode && (
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => handleCopy(item.prompt, item.id, e)}
                          className="p-2 rounded-lg bg-slate-900/90 text-white hover:bg-brand-600 transition-colors"
                          title="复制提示词"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (item.result_url) {
                              downloadMedia(item.result_url, `suberguo_${item.id}.${item.type === 'video' ? 'mp4' : 'png'}`, showToast);
                            }
                          }}
                          className="p-2 rounded-lg bg-slate-900/90 text-white hover:bg-brand-600 transition-colors"
                          title="下载"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDelete(item.id, e)}
                          className="p-2 rounded-lg bg-slate-900/90 text-red-400 hover:bg-red-600 hover:text-white transition-colors"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Bottom Caption */}
                  <div className={`p-2.5 space-y-1 transition-colors ${isSelected ? 'bg-brand-950/40' : 'bg-slate-900/90'}`}>
                    <div className="text-[11px] font-medium text-slate-200 line-clamp-1" title={item.prompt}>
                      {item.prompt}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>
                        {item.type === 'video'
                          ? (item.model ? `AI 视频 (${item.model})` : 'AI 视频')
                          : (item.model || 'AI 图像')}
                      </span>
                      {copiedId === item.id && <span className="text-brand-400">已复制!</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Load More Button */}
          {items.length < total && (
            <div className="py-6 flex flex-col items-center justify-center gap-2">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900/90 hover:bg-brand-600/20 border border-brand-500/30 text-brand-300 text-xs sm:text-sm font-medium transition-all shadow-lg hover:border-brand-500/60 disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-brand-400" />
                    <span>正在加载更多作品...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 text-brand-400" />
                    <span>加载更多作品 (已显示 {items.length} / 共 {total} 件)</span>
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}

      {/* Lightbox / Video Modal */}
      {activeMedia && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
          <div className="relative max-w-4xl w-full glass-panel rounded-xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-3 sm:p-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs px-2 py-0.5 rounded-full bg-brand-500/20 text-brand-300 font-semibold uppercase">
                  {activeMedia.type === 'video'
                    ? (activeMedia.model ? `AI 视频 · ${activeMedia.model}` : 'AI 视频')
                    : (activeMedia.model || 'AI 图像')}
                </span>
                <span className="text-xs text-slate-400">{activeMedia.created_at}</span>
              </div>
              <button
                onClick={() => setActiveMedia(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Media Content */}
            <div className="flex-1 overflow-auto p-2 sm:p-4 flex flex-col items-center justify-center bg-black/60 min-h-[220px] sm:min-h-[300px]">
              {activeMedia.type === 'video' ? (
                <>
                  <video
                    src={activeMedia.result_url}
                    poster={activeMedia.result_url?.replace(/\.mp4$/i, '.jpg')}
                    controls
                    autoPlay
                    playsInline
                    className="max-h-[55vh] sm:max-h-[65vh] w-auto rounded-lg shadow-xl"
                  />
                  <p className="text-[11px] text-indigo-300/85 text-center sm:hidden pt-2">
                    💡 提示：点击下方「下载作品」，在弹出菜单中选择「存储视频」即可直接保存到手机相册
                  </p>
                </>
              ) : (
                <>
                  <img
                    src={activeMedia.result_url}
                    alt={activeMedia.prompt}
                    className="max-h-[55vh] sm:max-h-[65vh] w-auto object-contain rounded-lg shadow-xl"
                  />
                  <p className="text-[11px] text-brand-300/85 text-center sm:hidden pt-2">
                    💡 提示：长按上方图片选择「存储到“照片”」，或点击下方「下载作品」
                  </p>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-3 sm:p-4 border-t border-white/10 bg-slate-900/90 space-y-2.5 sm:space-y-3">
              <p className="text-xs text-slate-300 leading-relaxed max-h-16 sm:max-h-20 overflow-y-auto">
                {activeMedia.prompt}
              </p>

              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 pt-1">
                {activeMedia.type === 'image' && onSendToVideo && (
                  <button
                    onClick={() => {
                      const img = activeMedia.result_url!;
                      const p = activeMedia.prompt;
                      setActiveMedia(null);
                      onSendToVideo(img, p);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 text-xs font-medium transition-colors"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>以此图生成视频</span>
                  </button>
                )}

                <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
                  <button
                    onClick={(e) => handleCopy(activeMedia.prompt, activeMedia.id, e)}
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedId === activeMedia.id ? '已复制' : '复制词'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeMedia.result_url) {
                        downloadMedia(activeMedia.result_url, `suberguo_${activeMedia.id}.${activeMedia.type === 'video' ? 'mp4' : 'png'}`, showToast);
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold shadow-md shadow-brand-600/30 transition-all"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>下载作品</span>
                  </button>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
};
