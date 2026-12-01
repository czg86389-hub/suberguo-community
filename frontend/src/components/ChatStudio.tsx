import React, { useState, useEffect, useRef } from 'react';
import { 
  MessageSquare, Sparkles, Send, Square, Plus, Trash2, Edit2, 
  Check, Copy, Image as ImageIcon, Video as VideoIcon, 
  Bot, User as UserIcon, Clapperboard, ShoppingBag, Lightbulb,
  ChevronRight, RefreshCw, Layers, Paperclip, FileText, FileSpreadsheet,
  File, X, UploadCloud, AlertCircle, Globe, ChevronDown
} from 'lucide-react';
import { apiChat } from '../api';
import { ChatConversation, ChatMessage, ChatRole, ChatModelItem, ChatAttachment } from '../types';

interface ChatStudioProps {
  userQuotaRemaining: number;
  quotaCost?: number;
  onRefreshUser: () => void;
  onSendToImage: (prompt: string) => void;
  onSendToVideo: (imageUrl: string | null, prompt: string) => void;
}

const ROLE_INFO: Record<ChatRole, { label: string; icon: React.FC<{ className?: string }>; desc: string; color: string; badge: string }> = {
  director: {
    label: '视觉导演',
    icon: Clapperboard,
    desc: '构图、镜头光影与顶级生图/视频提示词大师',
    color: 'from-purple-600 to-indigo-600',
    badge: '提示词架构师'
  },
  ecommerce: {
    label: '电商文案',
    icon: ShoppingBag,
    desc: 'Amazon/Shopify 爆款文案、卖点与商拍策划',
    color: 'from-amber-600 to-rose-600',
    badge: '爆款策划师'
  },
  general: {
    label: '全能助手',
    icon: Lightbulb,
    desc: '全场景多模态深度智脑与综合创作助理',
    color: 'from-cyan-600 to-blue-600',
    badge: '全场景智脑'
  }
};

const PROMPT_SUGGESTIONS: Record<ChatRole, string[]> = {
  director: [
    '欧美跨境降噪耳机，纯黑科技质感与特写光泽',
    '赛博朋克雨夜街道，霓虹倒影与全息投影慢运镜',
    '极简轻奢奶油风客厅，柔和阳光倾泻与大理石茶几',
    '未来主义概念超跑，穿行在山间云雾盘山弯道'
  ],
  ecommerce: [
    '为便携式手持挂烫机撰写 Amazon 爆款五点卖点',
    '智能运动手表多功能 Listing 高转化吸引力标题',
    '瑜伽服痛点营销文案与海外社交平台种草脚本',
    '宠物自动喂食器商业摄影场景图构思'
  ],
  general: [
    '帮我优化这段写给海外商业伙伴的合作邮件',
    '分析 2026 年跨境独立站视觉营销的核心增长点',
    '写一段充满悬念的科幻短剧开场白'
  ]
};

const ATTACHMENT_SUGGESTIONS = [
  { label: '🌐 提取网页商品文案', prompt: '请从该网页/文档中，精准提取核心商品名称、规格参数、详细介绍与核心卖点，过滤无关代码杂质。' },
  { label: '🛒 Amazon 爆款 Listing', prompt: '请根据该产品文档，提炼核心卖点，输出符合 Amazon 算法的高转化英文产品标题、5 点描述 (Bullet Points) 和详细产品介绍。' },
  { label: '🌐 全篇地道英译', prompt: '请将该文档内容完整翻译为地道、专业的美式英语，保持原排版结构与专业术语准确。' },
  { label: '🎯 核心痛点与卖点', prompt: '请深入挖掘该产品解决的消费者核心痛点，输出极具说服力的差异化营销卖点与海外营销话术。' },
  { label: '📋 产品参数规格表', prompt: '请将文档中的规格参数整理为清晰、规整的标准化产品参数属性对照表。' },
  { label: '🎨 商业摄影生图词', prompt: '根据该文档中的产品外观和使用场景，提炼生成 3 组世界顶级商业摄影级别的生图提示词 (Prompt)。' }
];

function getAttachmentIcon(fileType: string) {
  const ft = (fileType || '').toLowerCase();
  if (['html', 'htm', 'xhtml', 'xml'].includes(ft)) return <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  if (ft === 'pdf') return <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  if (['docx', 'doc', 'rtf'].includes(ft)) return <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
  if (['xlsx', 'xls', 'csv', 'tsv'].includes(ft)) return <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'].includes(ft)) return <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
  return <FileText className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}


// Simple yet high-end Markdown Formatter with Code Block copying
const MarkdownRenderer: React.FC<{ content: string; onCopyCode?: (code: string) => void }> = ({ content }) => {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];
  let codeLang = '';
  let [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const handleCopy = (codeText: string, idx: number) => {
    navigator.clipboard.writeText(codeText);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  lines.forEach((line, idx) => {
    if (line.startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = line.slice(3).trim() || 'text';
        codeBuffer = [];
      } else {
        const fullCode = codeBuffer.join('\n');
        const currentBlockIdx = idx;
        elements.push(
          <div key={`code-${idx}`} className="my-3 rounded-xl overflow-hidden border border-white/10 bg-slate-950 text-xs font-mono">
            <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-white/5 text-[11px] text-slate-400">
              <span className="uppercase font-semibold tracking-wider text-purple-300">{codeLang}</span>
              <button
                onClick={() => handleCopy(fullCode, currentBlockIdx)}
                className="flex items-center gap-1 hover:text-white transition-colors"
              >
                {copiedIdx === currentBlockIdx ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedIdx === currentBlockIdx ? '已复制' : '复制代码'}</span>
              </button>
            </div>
            <pre className="p-3.5 overflow-x-auto text-slate-200 leading-relaxed whitespace-pre-wrap">
              <code>{fullCode}</code>
            </pre>
          </div>
        );
        inCodeBlock = false;
        codeBuffer = [];
      }
      return;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      return;
    }

    // Format headers
    if (line.startsWith('### ')) {
      elements.push(<h3 key={idx} className="text-sm font-bold text-white mt-3 mb-1.5">{line.slice(4)}</h3>);
      return;
    }
    if (line.startsWith('## ')) {
      elements.push(<h2 key={idx} className="text-base font-bold text-white mt-4 mb-2 pb-1 border-b border-white/5">{line.slice(3)}</h2>);
      return;
    }
    if (line.startsWith('# ')) {
      elements.push(<h1 key={idx} className="text-lg font-extrabold text-white mt-4 mb-2">{line.slice(2)}</h1>);
      return;
    }

    // Bullet lists
    if (line.startsWith('- ') || line.startsWith('* ')) {
      elements.push(
        <div key={idx} className="flex items-start gap-2 ml-2 my-1 text-slate-300">
          <span className="w-1.5 h-1.5 rounded-full bg-purple-400 mt-2 shrink-0" />
          <span className="leading-relaxed">{renderInline(line.slice(2))}</span>
        </div>
      );
      return;
    }

    // Numbered lists
    const matchNum = line.match(/^(\d+)\.\s+(.*)/);
    if (matchNum) {
      elements.push(
        <div key={idx} className="flex items-start gap-2 ml-1 my-1 text-slate-300">
          <span className="font-mono text-purple-400 font-bold shrink-0">{matchNum[1]}.</span>
          <span className="leading-relaxed">{renderInline(matchNum[2])}</span>
        </div>
      );
      return;
    }

    // Empty line
    if (!line.trim()) {
      elements.push(<div key={idx} className="h-2" />);
      return;
    }

    // Normal paragraph
    elements.push(
      <p key={idx} className="leading-relaxed my-1 text-slate-200">
        {renderInline(line)}
      </p>
    );
  });

  // Flush code block if unclosed
  if (inCodeBlock && codeBuffer.length > 0) {
    const fullCode = codeBuffer.join('\n');
    elements.push(
      <div key="code-unclosed" className="my-3 rounded-xl overflow-hidden border border-white/10 bg-slate-950 text-xs font-mono p-3 text-slate-200">
        <pre className="overflow-x-auto whitespace-pre-wrap"><code>{fullCode}</code></pre>
      </div>
    );
  }

  return <div className="space-y-0.5">{elements}</div>;
};

// Helper for inline bold and code
function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*.*?\*\*|`.*?`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-bold text-white tracking-wide">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="px-1.5 py-0.5 mx-0.5 rounded bg-purple-500/10 text-purple-300 font-mono text-[11px] border border-purple-500/20">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

// Ultra-sleek Cybernetic AI Thinking Pod
const AIThinkingPod: React.FC<{ role: ChatRole; modelName?: string }> = ({ role, modelName }) => {
  const [hintIdx, setHintIdx] = useState(0);

  const thinkingHints: Record<ChatRole, string[]> = {
    director: [
      '正在架构视觉景深、光影质感与构图张力...',
      '正在提炼顶级 Midjourney / FLUX 专属英文生图提示词...',
      '正在解析镜头推拉摇移与动态运镜逻辑...'
    ],
    ecommerce: [
      '正在深入挖掘海外消费者核心痛点与心理诉求...',
      '正在构思高转化 Amazon / Shopify 爆款 Listing 与卖点...',
      '正在规划商业摄影场景构图与视觉营销方案...'
    ],
    general: [
      '正在调动全场景知识网络进行深度推理...',
      '正在梳理层次分明、逻辑严密的专业回答...',
      '正在精细润色语言表达与格式结构...'
    ]
  };

  const hints = thinkingHints[role] || thinkingHints.director;

  useEffect(() => {
    const timer = setInterval(() => {
      setHintIdx((prev) => (prev + 1) % hints.length);
    }, 2000);
    return () => clearInterval(timer);
  }, [hints.length]);

  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900/95 via-[#101526]/90 to-purple-950/40 p-4 border border-purple-500/30 shadow-2xl shadow-purple-950/40 select-none min-w-[280px] sm:min-w-[380px]">
      {/* Laser Light Sweep Streak across background */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-2xl">
        <div className="absolute top-0 bottom-0 w-36 bg-gradient-to-r from-transparent via-cyan-400/15 to-transparent skew-x-12 animate-shimmer-sweep" />
      </div>

      <div className="flex items-center gap-3.5 relative z-10">
        {/* Futuristic Quantum Orbit Core */}
        <div className="relative flex items-center justify-center w-10 h-10 shrink-0">
          {/* Outer rotating cyber ring with dual-tone glow */}
          <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-cyan-400 border-r-purple-500 animate-spin" />
          {/* Subtle glowing breathing halo */}
          <div className="absolute inset-0.5 rounded-full bg-purple-500/20 blur-sm animate-pulse" />
          {/* Inner core */}
          <div className="relative z-10 w-7 h-7 rounded-full bg-slate-950/90 flex items-center justify-center border border-white/15 shadow-inner">
            <Sparkles className="w-3.5 h-3.5 text-cyan-300 animate-pulse" />
          </div>
        </div>

        {/* Status titles and dynamic reasoning steps */}
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold tracking-wide text-transparent bg-clip-text bg-gradient-to-r from-purple-200 via-cyan-200 via-pink-200 to-purple-200 animate-shimmer-text">
              AI 正在深度思考中
            </span>
            {modelName && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 font-mono scale-90 -ml-1">
                {modelName}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400/90 truncate leading-relaxed transition-all duration-300">
            {hints[hintIdx]}
          </p>
        </div>

        {/* Cyber Neon Waveform Equalizer */}
        <div className="flex items-end gap-1 h-5 px-1 shrink-0">
          <span className="w-1 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee] animate-waveform-1" />
          <span className="w-1 rounded-full bg-purple-400 shadow-[0_0_8px_#c084fc] animate-waveform-2" />
          <span className="w-1 rounded-full bg-pink-400 shadow-[0_0_8px_#f472b6] animate-waveform-3" />
          <span className="w-1 rounded-full bg-indigo-400 shadow-[0_0_8px_#818cf8] animate-waveform-4" />
        </div>
      </div>
    </div>
  );
};

export const ChatStudio: React.FC<ChatStudioProps> = ({
  userQuotaRemaining,
  quotaCost = 0,
  onRefreshUser,
  onSendToImage,
  onSendToVideo,
}) => {
  // Conversations State
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(false);

  // Active Chat State
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [inputPrompt, setInputPrompt] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Attachment State (Document upload, 3MB limit)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // In-app Toast Notification State
  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'error' | 'warning' | 'info' | 'success' } | null>(null);

  const showToast = (text: string, type: 'error' | 'warning' | 'info' | 'success' = 'error') => {
    setToastMsg({ text, type });
  };

  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  // Mobile Drawer State for Conversations & Roles
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);


  // Selected Role & Model
  const [currentRole, setCurrentRole] = useState<ChatRole>('director');
  const [models, setModels] = useState<ChatModelItem[]>([
    {
      id: 'grok-chat-fast',
      name: 'Grok 快速响应',
      provider: 'grok2api',
      badge: '推荐·极速',
      description: '极速流式打字，出众的创意发散与提示词构思'
    },
    {
      id: 'grok-4.5-high',
      name: 'Grok 4.5 深度思考',
      provider: 'grok2api',
      badge: '最新·高阶',
      description: '高阶思考与深度推理，全场景创作与提示词架构'
    }
  ]);
  const [selectedModel, setSelectedModel] = useState<string>('grok-chat-fast');
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
  const modelDropdownRef = useRef<HTMLDivElement | null>(null);

  // Close model dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(event.target as Node)) {
        setIsModelDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectModel = async (modelId: string) => {
    setSelectedModel(modelId);
    setIsModelDropdownOpen(false);
    if (activeConvId) {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConvId ? { ...c, model: modelId } : c))
      );
      try {
        await apiChat.updateModel(activeConvId, modelId);
        const mInfo = models.find((m) => m.id === modelId);
        showToast(`已切换至「${mInfo?.name || modelId}」模型`, 'info');
      } catch (err) {
        console.error('Failed to persist model switch:', err);
      }
    }
  };

  // Renaming State
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editTitleVal, setEditTitleVal] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // 1. Load available models and conversations on mount & listen to model reload events
  useEffect(() => {
    loadModels();
    loadConversations();

    const handleReload = () => {
      loadModels();
    };
    window.addEventListener('chat:reload-models', handleReload);
    return () => window.removeEventListener('chat:reload-models', handleReload);
  }, []);

  const loadModels = async () => {
    try {
      const res = await apiChat.getModels();
      if (res.models && res.models.length > 0) {
        setModels(res.models);
        setSelectedModel((prev) => {
          if (res.models.some((m) => m.id === prev)) return prev;
          return res.default_model || res.models[0].id;
        });
      }
    } catch {}
  };

  const loadConversations = async () => {
    setLoadingConversations(true);
    try {
      const data = await apiChat.getConversations();
      setConversations(data);
      if (data.length > 0) {
        // Auto select first conversation
        setActiveConvId(data[0].id);
        setCurrentRole(data[0].system_role || 'director');
        if (data[0].model) {
          setSelectedModel(data[0].model);
        } else {
          setSelectedModel('grok-chat-fast');
        }
      } else {
        // Create initial default conversation
        handleNewChat('director');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingConversations(false);
    }
  };

  // 2. Load messages when active conversation changes
  useEffect(() => {
    if (!activeConvId) return;
    const fetchMessages = async () => {
      setLoadingMessages(true);
      try {
        const msgs = await apiChat.getMessages(activeConvId);
        setMessages(msgs);
        setTimeout(scrollToBottom, 100);
      } catch (err) {
        console.error(err);
      } finally {
        setLoadingMessages(false);
      }
    };
    fetchMessages();
  }, [activeConvId]);

  // 3. New Chat Handler
  const handleNewChat = async (role: ChatRole = currentRole) => {
    try {
      const roleLabel = ROLE_INFO[role].label;
      const newConv = await apiChat.createConversation({
        title: `新会话 (${roleLabel})`,
        system_role: role,
        model: selectedModel,
      });
      setConversations((prev) => [newConv, ...prev]);
      setActiveConvId(newConv.id);
      setCurrentRole(role);
      if (newConv.model) {
        setSelectedModel(newConv.model);
      }
      setMessages([]);
      setTimeout(() => textareaRef.current?.focus(), 150);
    } catch (err: any) {
      showToast(err.message || '创建会话失败', 'error');
    }
  };

  // 4. Delete Chat Handler
  const handleDeleteChat = async (convId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('确定要删除此对话历史吗？')) return;
    try {
      await apiChat.deleteConversation(convId);
      const remaining = conversations.filter((c) => c.id !== convId);
      setConversations(remaining);
      if (activeConvId === convId) {
        if (remaining.length > 0) {
          setActiveConvId(remaining[0].id);
          setCurrentRole(remaining[0].system_role || 'director');
        } else {
          handleNewChat();
        }
      }
    } catch (err: any) {
      showToast(err.message || '删除会话失败', 'error');
    }
  };

  // 5. Rename Chat Handler
  const handleSaveRename = async (convId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!editTitleVal.trim()) return;
    try {
      await apiChat.renameConversation(convId, editTitleVal.trim());
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: editTitleVal.trim() } : c))
      );
      setEditingConvId(null);
    } catch (err: any) {
      showToast(err.message || '修改名称失败', 'error');
    }
  };

  // 6. Attachment Upload Handlers
  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];

    // Max 3MB limit
    if (file.size > 3 * 1024 * 1024) {
      showToast(`文件体积超出限制！单文件需在 3MB 以内（当前约 ${(file.size / (1024 * 1024)).toFixed(1)}MB）。`, 'warning');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setIsUploadingAttachment(true);
    try {
      const att = await apiChat.uploadAttachment(file);
      setAttachments((prev) => [...prev, att]);
    } catch (err: any) {
      showToast(err.message || '上传或解析文件失败', 'error');
    } finally {
      setIsUploadingAttachment(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveAttachment = (attId: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== attId));
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isStreaming || isUploadingAttachment) return;
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.size > 3 * 1024 * 1024) {
        showToast(`文件体积超出限制！单文件需在 3MB 以内（当前约 ${(file.size / (1024 * 1024)).toFixed(1)}MB）。`, 'warning');
        return;
      }
      setIsUploadingAttachment(true);
      try {
        const att = await apiChat.uploadAttachment(file);
        setAttachments((prev) => [...prev, att]);
      } catch (err: any) {
        showToast(err.message || '上传或解析文件失败', 'error');
      } finally {
        setIsUploadingAttachment(false);
      }
    }
  };


  // 7. Send Message & Stream Response
  const handleSendMessage = async (textToSend?: string) => {
    const prompt = (textToSend || inputPrompt).trim();
    if ((!prompt && attachments.length === 0) || isStreaming) return;
    if (!activeConvId) return;

    if (quotaCost > 0 && userQuotaRemaining < quotaCost) {
      showToast(`可用额度不足！单次对话需 ${quotaCost} 点，当前剩余 ${userQuotaRemaining} 点。`, 'warning');
      return;
    }

    const currentAttachments = [...attachments];
    setAttachments([]);
    setInputPrompt('');

    const actualPrompt = prompt || (currentAttachments.length > 0 ? '请根据上传的文档内容进行专业分析与总结。' : '');

    const tempUserMsg: ChatMessage = {
      id: `temp_user_${Date.now()}`,
      conversation_id: activeConvId,
      role: 'user',
      content: actualPrompt,
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      created_at: new Date().toISOString(),
    };

    const tempAssistantMsg: ChatMessage = {
      id: `temp_ast_${Date.now()}`,
      conversation_id: activeConvId,
      role: 'assistant',
      content: '',
      isStreaming: true,
    };

    setMessages((prev) => [...prev, tempUserMsg, tempAssistantMsg]);
    setIsStreaming(true);
    setTimeout(scrollToBottom, 50);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    await apiChat.streamChat(
      {
        conversation_id: activeConvId,
        message: actualPrompt,
        model: selectedModel,
        system_role: currentRole,
        attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      },
      (chunk) => {
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant') {
            return [
              ...prev.slice(0, -1),
              { ...last, content: last.content + chunk },
            ];
          }
          return prev;
        });
        scrollToBottom();
      },
      (fullReply, msgId) => {
        setIsStreaming(false);
        abortControllerRef.current = null;
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant') {
            return [
              ...prev.slice(0, -1),
              { ...last, content: fullReply, id: msgId || last.id, isStreaming: false },
            ];
          }
          return prev;
        });
        onRefreshUser();
        // Refresh conversations to catch updated title and timestamp
        apiChat.getConversations().then(setConversations).catch(() => {});
      },
      (errMsg) => {
        setIsStreaming(false);
        abortControllerRef.current = null;
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'assistant') {
            return [
              ...prev.slice(0, -1),
              { ...last, content: `⚠️ ${errMsg}`, isStreaming: false },
            ];
          }
          return prev;
        });
      },
      abortController.signal
    );
  };

  // Stop Generation
  const handleStopStream = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  // Quick extract prompt for Image/Video
  const extractCleanPrompt = (text: string): string => {
    // If text has code block, use the first code block
    const codeMatch = text.match(/```(?:prompt|text|markdown)?\s*([\s\S]*?)```/);
    if (codeMatch && codeMatch[1]) {
      return codeMatch[1].trim();
    }
    // Check for "Prompt:" or "提示词:"
    const promptMatch = text.match(/(?:提示词|Prompt)[：:]\s*([^\n]+(?:\n[^\n]+)?)/i);
    if (promptMatch && promptMatch[1]) {
      return promptMatch[1].trim();
    }
    // Default: slice first 300 chars of text
    return text.slice(0, 400).trim();
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMsgId(msgId);
    setTimeout(() => setCopiedMsgId(null), 2000);
  };

  const activeConv = conversations.find((c) => c.id === activeConvId);

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] md:h-[calc(100vh-8.5rem)] rounded-2xl overflow-hidden glass-panel border border-white/10 shadow-2xl relative">
      {/* Mobile Drawer Overlay */}
      {isMobileDrawerOpen && (
        <div 
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 md:hidden animate-in fade-in duration-200"
          onClick={() => setIsMobileDrawerOpen(false)}
        />
      )}

      {/* ==================== LEFT SIDEBAR: CONVERSATIONS ==================== */}
      <aside className={`
        fixed inset-y-0 left-0 z-50 w-72 bg-[#090d15]/95 backdrop-blur-xl border-r border-white/10 flex flex-col justify-between shadow-2xl transition-transform duration-200 ease-in-out
        md:static md:w-72 md:bg-[#090d15]/90 md:border-white/5 md:shadow-none md:translate-x-0 md:flex
        ${isMobileDrawerOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
      `}>
        {/* Sidebar Header */}
        <div className="p-4 space-y-3.5 border-b border-white/5">
          <div className="flex items-center justify-between md:hidden pb-1">
            <span className="text-xs font-bold text-slate-300">历史会话与角色</span>
            <button
              onClick={() => setIsMobileDrawerOpen(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={() => {
              handleNewChat(currentRole);
              setIsMobileDrawerOpen(false);
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 hover:from-brand-500 hover:to-purple-500 text-white text-xs font-bold shadow-lg shadow-brand-500/20 transition-all group"
          >
            <Plus className="w-4 h-4 transition-transform group-hover:rotate-90" />
            <span>开启新对话</span>
          </button>

          {/* Role Filter Chips */}
          <div className="flex gap-1 p-1 bg-slate-900/80 rounded-xl border border-white/5">
            {(['director', 'ecommerce', 'general'] as ChatRole[]).map((r) => {
              const RoleIcon = ROLE_INFO[r].icon;
              const isActive = currentRole === r;
              return (
                <button
                  key={r}
                  onClick={() => {
                    setCurrentRole(r);
                    handleNewChat(r);
                    setIsMobileDrawerOpen(false);
                  }}
                  className={`flex-1 flex flex-col items-center py-1.5 px-1 rounded-lg text-[10px] font-medium transition-all ${
                    isActive
                      ? 'bg-purple-600/30 text-purple-200 border border-purple-500/40 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                  }`}
                  title={ROLE_INFO[r].desc}
                >
                  <RoleIcon className="w-3.5 h-3.5 mb-0.5" />
                  <span>{ROLE_INFO[r].label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <div className="px-3 py-1.5 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            历史对话流 ({conversations.length})
          </div>

          {loadingConversations ? (
            <div className="flex items-center justify-center py-8 text-xs text-slate-500 gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>载入会话中...</span>
            </div>
          ) : conversations.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-500">
              暂无历史对话，点击上方按钮开启
            </div>
          ) : (
            conversations.map((c) => {
              const isActive = c.id === activeConvId;
              const roleMeta = ROLE_INFO[c.system_role] || ROLE_INFO.director;
              const RoleIcon = roleMeta.icon;

              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setActiveConvId(c.id);
                    setCurrentRole(c.system_role);
                    if (c.model && !c.model.includes('grok-4.6') && !c.model.includes('grok-4.7')) {
                      setSelectedModel(c.model);
                    } else {
                      setSelectedModel('grok-chat-fast');
                    }
                    setIsMobileDrawerOpen(false);
                  }}
                  className={`group flex items-center justify-between p-2.5 rounded-xl cursor-pointer text-xs transition-all border ${
                    isActive
                      ? 'bg-purple-600/15 border-purple-500/40 text-white shadow-md'
                      : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className={`w-7 h-7 rounded-lg bg-gradient-to-br ${roleMeta.color} flex items-center justify-center text-white shrink-0 shadow-sm`}>
                      <RoleIcon className="w-3.5 h-3.5" />
                    </div>

                    {editingConvId === c.id ? (
                      <div className="flex items-center gap-1 flex-1 mr-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="text"
                          value={editTitleVal}
                          onChange={(e) => setEditTitleVal(e.target.value)}
                          className="w-full bg-slate-900 border border-purple-500 rounded px-1.5 py-0.5 text-xs text-white"
                          autoFocus
                        />
                        <button
                          onClick={(e) => handleSaveRename(c.id, e)}
                          className="text-emerald-400 hover:text-emerald-300"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{c.title}</div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1 font-mono">
                          <span>{roleMeta.label}</span>
                          <span>·</span>
                          <span>{c.updated_at?.slice(5, 10)}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actions on hover */}
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingConvId(c.id);
                        setEditTitleVal(c.title);
                      }}
                      className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                      title="重命名"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    <button
                      onClick={(e) => handleDeleteChat(c.id, e)}
                      className="p-1 rounded hover:bg-red-500/20 text-slate-500 hover:text-red-400"
                      title="删除对话"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sidebar Footer Info */}
        <div className="p-3 border-t border-white/5 text-[11px] text-slate-500 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-brand-400 animate-pulse" />
            <span>AI 视觉灵感引擎</span>
          </div>
          <span className="font-mono text-[10px] bg-slate-800/80 px-2 py-0.5 rounded text-slate-400">
            {quotaCost === 0 ? '免费畅聊' : `${quotaCost} 点/次`}
          </span>
        </div>
      </aside>

      {/* ==================== MAIN CHAT WORKSPACE ==================== */}
      <main className="flex-1 flex flex-col bg-[#0b0f17]/95 overflow-hidden relative">
        {/* Workspace Top Navigation Bar */}
        <header className="h-14 border-b border-white/10 px-3 sm:px-6 flex items-center justify-between shrink-0 bg-[#0b0f17]/95 backdrop-blur-md relative z-50">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {/* Mobile History Drawer Button */}
            <button
              onClick={() => setIsMobileDrawerOpen(true)}
              className="md:hidden flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-purple-950/60 hover:bg-purple-900 border border-purple-500/30 text-xs text-purple-200 font-medium active:scale-95 transition-all shrink-0 mr-1 sm:mr-0"
              title="查看历史对话与切换角色"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>切换会话</span>
            </button>

            <div className={`w-8 h-8 rounded-xl bg-gradient-to-tr ${ROLE_INFO[currentRole].color} flex items-center justify-center text-white shadow-md shadow-purple-500/20 shrink-0`}>
              {React.createElement(ROLE_INFO[currentRole].icon, { className: 'w-4 h-4' })}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-bold text-xs sm:text-sm text-white tracking-wide truncate max-w-[120px] sm:max-w-xs">
                  {activeConv?.title || '新对话'}
                </span>
                <span className="text-[9px] sm:text-[10px] px-1.5 sm:px-2 py-0.5 rounded-full font-medium bg-purple-500/10 text-purple-300 border border-purple-500/20 shrink-0">
                  {ROLE_INFO[currentRole].badge}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block truncate">
                {ROLE_INFO[currentRole].desc}
              </p>
            </div>
          </div>

          {/* Right Side: Model Selector Dropdown & Engine Status */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Model Selector Dropdown */}
            <div className="relative z-40" ref={modelDropdownRef}>
              <button
                type="button"
                onClick={() => {
                  if (!isModelDropdownOpen) {
                    loadModels();
                  }
                  setIsModelDropdownOpen(!isModelDropdownOpen);
                }}
                className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-white/10 hover:border-purple-500/50 text-xs text-slate-200 transition-all shadow-sm group cursor-pointer"
                title="点击切换当前对话的 AI 模型"
              >
                <Bot className="w-3.5 h-3.5 text-purple-400 group-hover:scale-110 transition-transform" />
                <span className="font-medium truncate max-w-[85px] sm:max-w-[140px] text-white">
                  {(models.find((m) => m.id === selectedModel) || models[0])?.name || selectedModel}
                </span>
                {(models.find((m) => m.id === selectedModel) || models[0])?.badge && (
                  <span className="hidden sm:inline text-[9px] px-1.5 py-0.5 rounded-md bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    {(models.find((m) => m.id === selectedModel) || models[0])?.badge}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${isModelDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {/* Invisible Backdrop to close dropdown and prevent message clicks */}
              {isModelDropdownOpen && (
                <div 
                  className="fixed inset-0 z-40 bg-black/20"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsModelDropdownOpen(false);
                  }}
                />
              )}

              {/* Dropdown Menu */}
              {isModelDropdownOpen && (
                <div className="absolute right-0 top-full mt-2 w-72 sm:w-84 rounded-2xl bg-[#0f1422] border border-white/20 shadow-2xl shadow-black z-50 p-2 space-y-1 animate-in fade-in slide-in-from-top-2 duration-150 ring-1 ring-purple-500/20">
                  <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between bg-slate-900/50 rounded-xl mb-1">
                    <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">选择对话与推理模型</span>
                    <span className="text-[10px] text-purple-400 font-mono">共 {models.length} 个可用</span>
                  </div>

                  <div className="max-h-72 overflow-y-auto space-y-1 pt-1 pr-0.5 divide-y divide-white/5">
                    {models.map((m) => {
                      const isSelected = m.id === selectedModel;
                      return (
                        <div
                          key={m.id}
                          onClick={() => handleSelectModel(m.id)}
                          className={`p-2.5 rounded-xl cursor-pointer transition-all border text-left mt-1 ${
                            isSelected
                              ? 'bg-purple-600/25 border-purple-500/60 text-white shadow-sm'
                              : 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-bold text-xs truncate">{m.name}</span>
                              {m.badge && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded font-medium bg-purple-500/20 text-purple-300 border border-purple-500/30 shrink-0">
                                  {m.badge}
                                </span>
                              )}
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 stroke-[2.5]" />}
                          </div>
                          {m.description && (
                            <p className="text-[10px] text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                              {m.description}
                            </p>
                          )}
                          <div className="mt-1 flex items-center gap-1 text-[9px] text-slate-500 font-mono">
                            <span>模型 ID: {m.id}</span>
                            {m.provider && <span>· {m.provider}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Status Indicator */}
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-[11px] font-medium hidden lg:inline">就绪</span>
            </div>
          </div>
        </header>

        {/* Floating In-App Toast Notification */}
        {toastMsg && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 pointer-events-auto shadow-2xl transition-all">
            <div className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl border backdrop-blur-md text-xs sm:text-sm font-medium shadow-2xl ${
              toastMsg.type === 'error'
                ? 'bg-rose-950/95 border-rose-500/50 text-rose-200 shadow-rose-950/60'
                : toastMsg.type === 'warning'
                ? 'bg-amber-950/95 border-amber-500/50 text-amber-200 shadow-amber-950/60'
                : 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200 shadow-emerald-950/60'
            }`}>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{toastMsg.text}</span>
              <button
                type="button"
                onClick={() => setToastMsg(null)}
                className="p-1 hover:bg-white/10 rounded-lg ml-2 transition-colors opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Message Stream Scroll Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {loadingMessages ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500 gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-purple-400" />
              <span>载入对话记录中...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4 py-12">
              <div className={`w-16 h-16 rounded-2xl bg-gradient-to-tr ${ROLE_INFO[currentRole].color} flex items-center justify-center shadow-xl shadow-purple-600/30`}>
                {React.createElement(ROLE_INFO[currentRole].icon, { className: 'w-8 h-8 text-white' })}
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-white tracking-wide">
                  您好，我是您的 {ROLE_INFO[currentRole].label}
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {ROLE_INFO[currentRole].desc}。告诉我您的构想或商品信息，我将为您输出世界级的提示词或转化文案！
                </p>
              </div>

              {/* Suggestions Grid */}
              <div className="w-full pt-4 space-y-2">
                <div className="text-[11px] font-medium text-slate-400 text-left">尝试快捷提问:</div>
                <div className="grid grid-cols-1 gap-2">
                  {PROMPT_SUGGESTIONS[currentRole].map((sug, i) => (
                    <button
                      key={i}
                      onClick={() => handleSendMessage(sug)}
                      className="text-left text-xs p-2.5 rounded-xl bg-slate-900/60 hover:bg-purple-900/20 border border-white/5 hover:border-purple-500/30 text-slate-300 hover:text-white transition-all flex items-center justify-between group"
                    >
                      <span className="truncate">{sug}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-purple-400 shrink-0 ml-2" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={m.id || idx}
                  className={`flex items-start gap-3 max-w-3xl ${isUser ? 'ml-auto flex-row-reverse' : 'mr-auto'}`}
                >
                  {/* Avatar */}
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-md transition-all duration-300 ${
                      isUser
                        ? 'bg-purple-600/30 border border-purple-500/40 text-purple-200'
                        : `bg-gradient-to-tr ${ROLE_INFO[currentRole].color} text-white shadow-purple-500/20`
                    } ${!isUser && m.isStreaming ? 'ring-2 ring-cyan-400/60 shadow-[0_0_18px_rgba(34,211,238,0.6)] animate-pulse' : ''}`}
                  >
                    {isUser ? <UserIcon className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
                  </div>

                  {/* Bubble Container */}
                  <div className={`space-y-2 max-w-[85%] sm:max-w-[90%]`}>
                    <div
                      className={`rounded-2xl text-xs sm:text-sm shadow-xl transition-all ${
                        isUser
                          ? 'p-4 bg-purple-600/20 border border-purple-500/30 text-purple-100 rounded-tr-none'
                          : m.isStreaming && !m.content
                            ? 'p-0 bg-transparent border-0 shadow-none'
                            : 'p-4 glass-panel border border-white/10 text-slate-200 rounded-tl-none relative'
                      }`}
                    >
                      {isUser ? (
                        <div className="space-y-2">
                          {/* Attached files badge list */}
                          {m.attachments && m.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2 pb-1.5 border-b border-purple-400/20">
                              {m.attachments.map((att, attIdx) => (
                                <div
                                  key={attIdx}
                                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/40 border border-purple-400/30 text-xs text-purple-200 shadow-sm"
                                >
                                  {getAttachmentIcon(att.file_type)}
                                  <span className="max-w-[180px] truncate font-medium" title={att.original_name || att.file_name}>
                                    {att.original_name || att.file_name}
                                  </span>
                                  <span className="text-[10px] text-purple-300/60 font-mono">
                                    ({formatFileSize(att.file_size)})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                        </div>
                      ) : m.isStreaming && !m.content ? (
                        <AIThinkingPod 
                          role={currentRole} 
                          modelName={(models.find((item) => item.id === (activeConv?.model || selectedModel)) || models[0])?.name} 
                        />
                      ) : (
                        <div>
                          <MarkdownRenderer content={m.content} />
                          {m.isStreaming && (
                            <span className="inline-flex items-center gap-1 ml-1.5 align-middle select-none">
                              <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-gradient-to-r from-cyan-400 to-purple-400 shadow-[0_0_8px_#38bdf8]" />
                              </span>
                              <span className="h-3.5 w-1 rounded-full bg-gradient-to-b from-cyan-300 via-purple-400 to-pink-400 shadow-[0_0_8px_rgba(192,132,252,0.8)] animate-pulse" />
                            </span>
                          )}
                          {m.isStreaming && (
                            <div className="flex items-center justify-between text-[11px] text-slate-400/80 pt-2 border-t border-white/5 mt-3 select-none">
                              <div className="flex items-center gap-1.5 text-purple-300/80 font-mono">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                <span>正在高速流式输出中...</span>
                              </div>
                              <button
                                type="button"
                                onClick={handleStopStream}
                                className="text-slate-400 hover:text-red-400 transition-colors flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-white/5 hover:bg-red-500/10 cursor-pointer"
                              >
                                <Square className="w-2.5 h-2.5 fill-current" />
                                <span>停止生成</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* AI Bubble Action Bar (Copy + Quick Send to Image/Video) */}
                    {!isUser && !m.isStreaming && m.content && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1">
                        <button
                          onClick={() => handleCopyMessage(m.id, m.content)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-slate-400 hover:text-white border border-white/5 transition-colors"
                          title="复制全文"
                        >
                          {copiedMsgId === m.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedMsgId === m.id ? '已复制' : '复制全文'}</span>
                        </button>

                        <button
                          onClick={() => onSendToImage(extractCleanPrompt(m.content))}
                          className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-brand-600/20 hover:bg-brand-600 text-brand-300 hover:text-white border border-brand-500/30 font-medium transition-all shadow-sm"
                          title="提取提示词并一键填入图片工坊"
                        >
                          <ImageIcon className="w-3 h-3" />
                          <span>🎨 一键以此生图</span>
                        </button>

                        <button
                          onClick={() => onSendToVideo(null, extractCleanPrompt(m.content))}
                          className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/30 font-medium transition-all shadow-sm"
                          title="提取提示词并一键填入视频工坊"
                        >
                          <VideoIcon className="w-3 h-3" />
                          <span>🎬 一键以此做视频</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Console Input Bar */}
        <div
          className="p-2.5 sm:p-4 border-t border-white/10 bg-[#090d15]/90 space-y-2 sm:space-y-3 shrink-0"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
        >
          {/* Quick suggestions or Attachment smart suggestions */}
          {attachments.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-purple-300">
                <span className="flex items-center gap-1.5 font-medium">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400 animate-pulse" />
                  已载入文档，点击快捷指令立即处理：
                </span>
                <span className="text-[10px] text-slate-500">（单文件 ≤ 3MB）</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 text-[11px] scrollbar-none">
                {ATTACHMENT_SUGGESTIONS.map((sug, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setInputPrompt((prev) => (prev ? `${prev}\n\n${sug.prompt}` : sug.prompt));
                    }}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-purple-950/60 border border-purple-500/30 text-purple-200 hover:bg-purple-900/80 hover:border-purple-400 hover:text-white transition-all shadow-sm flex items-center gap-1"
                  >
                    <span>{sug.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : messages.length > 0 ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-1 text-[11px] text-slate-400 scrollbar-none">
              <span className="shrink-0 text-slate-500 font-medium">灵感推荐:</span>
              {PROMPT_SUGGESTIONS[currentRole].map((sug, i) => (
                <button
                  key={i}
                  onClick={() => setInputPrompt(sug)}
                  className="shrink-0 px-2.5 py-1 rounded-full bg-slate-900 border border-white/5 hover:border-purple-500/40 hover:text-purple-300 transition-colors"
                >
                  {sug}
                </button>
              ))}
            </div>
          ) : null}

          {/* Pending Attachments List */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-purple-950/30 border border-purple-500/25">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-900/90 border border-purple-400/40 text-xs text-purple-100 shadow-sm"
                >
                  {getAttachmentIcon(att.file_type)}
                  <span className="max-w-[140px] sm:max-w-[200px] truncate font-medium" title={att.original_name || att.file_name}>
                    {att.original_name || att.file_name}
                  </span>
                  <span className="text-[10px] text-purple-300/60 font-mono">
                    ({formatFileSize(att.file_size)})
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(att.id)}
                    className="p-0.5 hover:bg-white/10 rounded-full text-slate-400 hover:text-rose-400 transition-colors"
                    title="移除附件"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <span className="text-[11px] text-purple-300/70 ml-1">
                ✓ 文本已提取，发送时自动注入上下文
              </span>
            </div>
          )}

          {/* Uploading indicator */}
          {isUploadingAttachment && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-950/40 border border-indigo-500/30 text-xs text-indigo-300 animate-pulse">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>正在解析文档/网页内容（HTML/PDF/Word/Excel/TXT等），请稍候...</span>
            </div>
          )}

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept=".html,.htm,.xhtml,.xml,.pdf,.doc,.docx,.rtf,.txt,.md,.markdown,.csv,.tsv,.xlsx,.xls,.json,.yaml,.yml,.log"
            onChange={handleFileSelected}
          />

          {/* Input Box */}
          <div className="flex items-end gap-1.5 sm:gap-2 bg-slate-900/90 border border-white/10 focus-within:border-purple-500/60 rounded-xl sm:rounded-2xl p-1.5 sm:p-2.5 shadow-xl transition-all">
            {/* Attachment Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingAttachment || isStreaming}
              className="p-2 rounded-xl text-slate-400 hover:text-purple-300 hover:bg-white/5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              title="上传文档/网页附件（HTML 网页、PDF、Word、Excel、CSV、TXT等，单文件 ≤ 3MB）"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              ref={textareaRef}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={
                attachments.length > 0
                  ? "针对文档输入指令（如翻译、提炼卖点、写描述...）"
                  : "输入您的问题或需求... (Enter 发送，可点📎传≤3MB文档)"
              }
              rows={2}
              className="flex-1 bg-transparent text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 resize-none focus:outline-none p-1 leading-relaxed"
            />

            {isStreaming ? (
              <button
                onClick={handleStopStream}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-600/20 hover:bg-red-600 text-red-400 hover:text-white border border-red-500/30 text-xs font-semibold transition-all shrink-0 shadow-md"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>停止</span>
              </button>
            ) : (
              <button
                onClick={() => handleSendMessage()}
                disabled={(!inputPrompt.trim() && attachments.length === 0) || isUploadingAttachment}
                className="flex items-center justify-center p-2.5 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 text-white shadow-lg shadow-brand-500/25 transition-all disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                title="发送 (Enter)"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
