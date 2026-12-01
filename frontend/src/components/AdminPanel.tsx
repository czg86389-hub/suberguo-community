import React, { useState, useEffect, useCallback } from 'react';
import { 
  ShieldCheck, Server, Users, Settings, Plus, Trash2, 
  RefreshCw, CheckCircle2, AlertCircle, Edit3, Key, Link as LinkIcon,
  Image as ImageIcon, Video as VideoIcon, BarChart3, Search, Eye, EyeOff,
  Filter, Download, Copy, Check, X, Maximize2, AlertTriangle,
  UserCheck, Flame, Sparkles, Clock, Layers, Zap, Ticket, ExternalLink, Gift, FileText, UserPlus,
  MessageSquare, ChevronDown, ChevronUp, Save, Crown
} from 'lucide-react';
import { apiAdmin, apiCdk, apiInvitation, downloadMedia } from '../api';
import { Provider, ProviderFetchModelsResult, AdminStats, AdminUserItem, AdminTaskItem, CDKItem, CDKStats, InvitationItem, InvitationStats } from '../types';
import { AdminUserAudit, AdminReferencePreview, AdminAccessPanel, formatAuditTime } from './AdminUserAudit';
import { AdminMessagesPanel } from './AdminMessagesPanel';

interface AdminPanelProps {
  onSettingsUpdated?: () => void;
  initialTab?: 'overview' | 'users' | 'audit' | 'providers' | 'settings' | 'cdk' | 'invitation' | 'access' | 'messages';
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ onSettingsUpdated, initialTab = 'overview' }) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'audit' | 'providers' | 'settings' | 'cdk' | 'invitation' | 'access' | 'messages'>(initialTab);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  
  // ==================== 1. Stats State ====================
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // ==================== 2. Users State ====================
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [inspectUser, setInspectUser] = useState<AdminUserItem | null>(null);
  const [referenceTask, setReferenceTask] = useState<AdminTaskItem | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [userOnlineFilter, setUserOnlineFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [autoRefreshUsers, setAutoRefreshUsers] = useState<boolean>(true);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editQuotaVal, setEditQuotaVal] = useState<number>(20);
  const [editingBonusUserId, setEditingBonusUserId] = useState<number | null>(null);
  const [editBonusVal, setEditBonusVal] = useState<number>(0);
  const [vipManageUser, setVipManageUser] = useState<AdminUserItem | null>(null);
  const [updatingVip, setUpdatingVip] = useState<boolean>(false);
  const [customVipDate, setCustomVipDate] = useState<string>('');
  const [arbitraryDurationVal, setArbitraryDurationVal] = useState<number>(30);
  const [arbitraryDurationUnit, setArbitraryDurationUnit] = useState<'days' | 'hours'>('days');

  const formatTimeAgo = (secondsAgo: number | null | undefined, dateStr: string | null | undefined): string => {
    if (secondsAgo === null || secondsAgo === undefined) {
      if (!dateStr) return '从未上线';
      return formatAuditTime(dateStr);
    }
    if (secondsAgo < 60) return '刚刚';
    if (secondsAgo < 3600) return `${Math.floor(secondsAgo / 60)}分钟前`;
    if (secondsAgo < 86400) return `${Math.floor(secondsAgo / 3600)}小时前`;
    if (secondsAgo < 86400 * 7) return `${Math.floor(secondsAgo / 86400)}天前`;
    return dateStr ? formatAuditTime(dateStr) : '很久以前';
  };
  const [resetUser, setResetUser] = useState<{ id: number; username: string } | null>(null);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // ==================== 3. Audit / Tasks State ====================
  const [tasks, setTasks] = useState<AdminTaskItem[]>([]);
  const [tasksTotal, setTasksTotal] = useState(0);
  const [tasksPage, setTasksPage] = useState(1);
  const tasksPageSize = 24;
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [filterUserId, setFilterUserId] = useState<number | ''>('');
  const [filterType, setFilterType] = useState<string>('');
  const [filterModel, setFilterModel] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [searchPrompt, setSearchPrompt] = useState<string>('');
  const [lightboxItem, setLightboxItem] = useState<AdminTaskItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [batchDeletingTasks, setBatchDeletingTasks] = useState<boolean>(false);

  // ==================== 4. Providers State ====================
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<{ id: number; success: boolean; message: string } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newProvider, setNewProvider] = useState({
    name: '',
    base_url: '',
    api_key: '',
    models_str: 'gpt-image-2, gpt-image-2.5-flare, gpt-image-2.5-sunburst, grok-imagine-image-2.0, grok-imagine-video',
    priority: 1,
    is_active: true,
    is_admin_only: false
  });
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [editProviderForm, setEditProviderForm] = useState({
    name: '',
    base_url: '',
    api_key: '',
    models_str: '',
    priority: 1,
    is_active: true,
    is_admin_only: false
  });
  const [savingEditProvider, setSavingEditProvider] = useState(false);

  // Model Fetch & Sync State
  const [fetchModelsProvider, setFetchModelsProvider] = useState<Provider | null>(null);
  const [fetchingModelsId, setFetchingModelsId] = useState<number | null>(null);
  const [fetchedData, setFetchedData] = useState<ProviderFetchModelsResult | null>(null);
  const [selectedSyncModels, setSelectedSyncModels] = useState<string[]>([]);
  const [syncingModels, setSyncingModels] = useState(false);
  const [syncSuccessMsg, setSyncSuccessMsg] = useState<string | null>(null);
  const [showOtherModels, setShowOtherModels] = useState(false);
  const [fetchingInEdit, setFetchingInEdit] = useState(false);

  const VIDEO_KEYWORDS = ['video', 'veo', 'sora', 'kling', 'runway', 'gen-2', 'gen-3', 'cogvideo', 'animate', 'luma', 'haiper', 'minimax', 'pika', 'vid'];
  const isVideoModel = (m: string) => VIDEO_KEYWORDS.some((kw) => m.toLowerCase().includes(kw));

  const IMAGE_KEYWORDS = ['image', 'imagen', 'flux', 'midjourney', 'dall-e', 'sd', 'stable-diffusion', 'recraft', 'ideogram'];
  const isImageModel = (m: string) => {
    const lower = m.toLowerCase();
    return IMAGE_KEYWORDS.some((kw) => lower.includes(kw)) && !isVideoModel(m);
  };

  // ==================== 5. Settings State ====================
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [hiddenChatModels, setHiddenChatModels] = useState<string[]>([]);
  const [hiddenImageModels, setHiddenImageModels] = useState<string[]>([]);
  const [hiddenVideoModels, setHiddenVideoModels] = useState<string[]>([]);
  const [visibilityTab, setVisibilityTab] = useState<'chat' | 'image' | 'video'>('chat');
  const [savingVisibility, setSavingVisibility] = useState<string | null>(null);
  const [visibilityFeedback, setVisibilityFeedback] = useState<string | null>(null);

  const { allImageModels, allVideoModels, allChatModels, allProviderModels } = React.useMemo(() => {
    const imgSet = new Set<string>(['gpt-image-2', 'grok-imagine-image-2.0']);
    const vidSet = new Set<string>(['grok-imagine-video']);
    const chatSet = new Set<string>(['grok-chat-fast', 'grok-4.5-high']);
    const allSet = new Set<string>(['gpt-image-2', 'grok-imagine-image-2.0', 'grok-imagine-video']);

    providers.filter((p) => p.is_active).forEach((p) => {
      (p.supported_models || []).forEach((m) => {
        const mStr = String(m).trim();
        if (!mStr || mStr === '*') return;
        allSet.add(mStr);
        if (isVideoModel(mStr)) {
          vidSet.add(mStr);
        } else if (isImageModel(mStr)) {
          imgSet.add(mStr);
        } else {
          chatSet.add(mStr);
        }
      });
    });

    // Ensure all currently hidden models are included so they can be unhidden anytime
    hiddenVideoModels.forEach((m) => vidSet.add(m));
    hiddenImageModels.forEach((m) => imgSet.add(m));
    hiddenChatModels.forEach((m) => chatSet.add(m));

    return {
      allImageModels: Array.from(imgSet),
      allVideoModels: Array.from(vidSet),
      allChatModels: Array.from(chatSet),
      allProviderModels: Array.from(allSet),
    };
  }, [providers, hiddenChatModels, hiddenImageModels, hiddenVideoModels]);

  const handleUpdateVisibility = async (
    type: 'chat' | 'image' | 'video',
    newHiddenList: string[],
    actionDesc?: string
  ) => {
    if (type === 'chat') setHiddenChatModels(newHiddenList);
    else if (type === 'image') setHiddenImageModels(newHiddenList);
    else if (type === 'video') setHiddenVideoModels(newHiddenList);

    setSavingVisibility(type);
    try {
      const payload: Record<string, any> = {};
      if (type === 'chat') payload.hidden_chat_models = JSON.stringify(newHiddenList);
      if (type === 'image') payload.hidden_image_models = JSON.stringify(newHiddenList);
      if (type === 'video') payload.hidden_video_models = JSON.stringify(newHiddenList);

      await apiAdmin.updateSettings(payload);
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
      window.dispatchEvent(new CustomEvent('generate:reload-models'));
      setVisibilityFeedback(actionDesc || '设置已实时保存并生效到用户端！');
      setTimeout(() => setVisibilityFeedback(null), 4000);
    } catch (err: any) {
      alert(err.message || '保存可见性设置失败');
    } finally {
      setSavingVisibility(null);
    }
  };

  const handleSaveAllVisibility = async () => {
    setSavingVisibility('all');
    try {
      await apiAdmin.updateSettings({
        hidden_chat_models: JSON.stringify(hiddenChatModels),
        hidden_image_models: JSON.stringify(hiddenImageModels),
        hidden_video_models: JSON.stringify(hiddenVideoModels),
      });
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
      window.dispatchEvent(new CustomEvent('generate:reload-models'));
      setVisibilityFeedback('已成功保存所有版块的模型可见性设置并同步到用户端！');
      setTimeout(() => setVisibilityFeedback(null), 4000);
    } catch (err: any) {
      alert(err.message || '保存失败');
    } finally {
      setSavingVisibility(null);
    }
  };

  // ==================== 6. CDK State ====================
  const [cdkItems, setCdkItems] = useState<CDKItem[]>([]);
  const [cdkTotal, setCdkTotal] = useState(0);
  const [cdkPage, setCdkPage] = useState(1);
  const cdkPageSize = 30;
  const [cdkStats, setCdkStats] = useState<CDKStats | null>(null);
  const [cdkBatches, setCdkBatches] = useState<string[]>([]);
  const [loadingCdk, setLoadingCdk] = useState(false);
  const [cdkFilterBatch, setCdkFilterBatch] = useState<string>('');
  const [cdkFilterStatus, setCdkFilterStatus] = useState<string>('');
  const [cdkFilterSearch, setCdkFilterSearch] = useState<string>('');

  // CDK Generator Form State
  const [genCount, setGenCount] = useState<number>(50);
  const [genPoints, setGenPoints] = useState<number>(30);
  const [genBatchName, setGenBatchName] = useState<string>('');
  const [genPrefix, setGenPrefix] = useState<string>('SBG');
  const [generatingCdk, setGeneratingCdk] = useState(false);
  const [copiedCdkId, setCopiedCdkId] = useState<number | null>(null);
  const [copiedBatchMsg, setCopiedBatchMsg] = useState<string | null>(null);
  const [exportingRaw, setExportingRaw] = useState(false);

  // ==================== 7. Invitation State ====================
  const [invItems, setInvItems] = useState<InvitationItem[]>([]);
  const [invTotal, setInvTotal] = useState(0);
  const [invPage, setInvPage] = useState(1);
  const invPageSize = 30;
  const [invStats, setInvStats] = useState<InvitationStats | null>(null);
  const [invBatches, setInvBatches] = useState<string[]>([]);
  const [loadingInv, setLoadingInv] = useState(false);
  const [invFilterBatch, setInvFilterBatch] = useState<string>('');
  const [invFilterStatus, setInvFilterStatus] = useState<string>('');
  const [invFilterSearch, setInvFilterSearch] = useState<string>('');

  // Invitation Generator Form State
  const [genInvCount, setGenInvCount] = useState<number>(20);
  const [genInvDurationDays, setGenInvDurationDays] = useState<number>(1);
  const [genInvBatchName, setGenInvBatchName] = useState<string>('');
  const [genInvMaxUses, setGenInvMaxUses] = useState<number>(1);
  const [genInvRewardQuota, setGenInvRewardQuota] = useState<number>(0);
  const [genInvPrefix, setGenInvPrefix] = useState<string>('SBG');
  const [generatingInv, setGeneratingInv] = useState(false);
  const [copiedInvId, setCopiedInvId] = useState<number | null>(null);
  const [copiedInvBatchMsg, setCopiedInvBatchMsg] = useState<string | null>(null);
  const [exportingInvRaw, setExportingInvRaw] = useState(false);

  // ==================== Data Loaders ====================
  const loadStats = useCallback(async (silent: boolean = false) => {
    if (!silent) setLoadingStats(true);
    try {
      const data = await apiAdmin.getStats();
      setStats(data);
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setLoadingStats(false);
    }
  }, []);

  const loadUsers = useCallback(async (silent: boolean = false) => {
    if (!silent) setLoadingUsers(true);
    try {
      const data = await apiAdmin.getUsers();
      setUsers(data);
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setLoadingUsers(false);
    }
  }, []);

  const loadTasks = useCallback(async (page: number = tasksPage) => {
    setLoadingTasks(true);
    try {
      const data = await apiAdmin.getTasks({
        user_id: filterUserId !== '' ? Number(filterUserId) : undefined,
        type: filterType || undefined,
        model: filterModel || undefined,
        status: filterStatus || undefined,
        search: searchPrompt || undefined,
        page,
        page_size: tasksPageSize,
      });
      setTasks(data.items);
      setTasksTotal(data.total);
      setTasksPage(page);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingTasks(false);
    }
  }, [filterUserId, filterType, filterModel, filterStatus, searchPrompt, tasksPage, tasksPageSize]);

  const loadProviders = async () => {
    setLoadingProviders(true);
    try {
      const data = await apiAdmin.getProviders();
      setProviders(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingProviders(false);
    }
  };

  const parseHiddenList = (raw: any): string[] => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try {
      const p = JSON.parse(raw);
      if (Array.isArray(p)) return p;
    } catch {}
    return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  };

  const loadSettings = async () => {
    try {
      const data = await apiAdmin.getSettings();
      setSettings(data);
      setHiddenChatModels(parseHiddenList(data.hidden_chat_models));
      setHiddenImageModels(parseHiddenList(data.hidden_image_models));
      setHiddenVideoModels(parseHiddenList(data.hidden_video_models));
    } catch (e) {
      console.error(e);
    }
  };

  const loadCdk = useCallback(async (page: number = cdkPage) => {
    setLoadingCdk(true);
    try {
      const data = await apiCdk.list({
        batch_name: cdkFilterBatch || undefined,
        status: cdkFilterStatus || undefined,
        search: cdkFilterSearch || undefined,
        page,
        page_size: cdkPageSize
      });
      setCdkItems(data.items);
      setCdkTotal(data.total);
      setCdkPage(data.page);
      setCdkStats(data.stats);
      setCdkBatches(data.batches);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingCdk(false);
    }
  }, [cdkFilterBatch, cdkFilterStatus, cdkFilterSearch, cdkPage]);

  const loadInvitations = useCallback(async (page: number = invPage) => {
    setLoadingInv(true);
    try {
      const data = await apiInvitation.list({
        batch_name: invFilterBatch || undefined,
        status: invFilterStatus || undefined,
        search: invFilterSearch || undefined,
        page,
        page_size: invPageSize
      });
      setInvItems(data.items);
      setInvTotal(data.total);
      setInvPage(data.page);
      setInvStats(data.stats);
      setInvBatches(data.batches);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingInv(false);
    }
  }, [invFilterBatch, invFilterStatus, invFilterSearch, invPage]);

  useEffect(() => {
    if (activeTab === 'overview') {
      loadStats();
    } else if (activeTab === 'users') {
      loadUsers();
    } else if (activeTab === 'audit') {
      loadTasks(1);
      if (users.length === 0) loadUsers();
    } else if (activeTab === 'providers') {
      loadProviders();
    } else if (activeTab === 'settings') {
      loadSettings();
    } else if (activeTab === 'cdk') {
      loadCdk(1);
    } else if (activeTab === 'invitation') {
      loadInvitations(1);
    }
  }, [activeTab]);

  // Real-time automatic polling for Users tab (10s) and Overview tab (15s)
  useEffect(() => {
    if (activeTab === 'users' && autoRefreshUsers) {
      const timer = setInterval(() => {
        loadUsers(true);
      }, 10000);
      return () => clearInterval(timer);
    }
  }, [activeTab, autoRefreshUsers, loadUsers]);

  useEffect(() => {
    if (activeTab === 'overview') {
      const timer = setInterval(() => {
        loadStats(true);
      }, 15000);
      return () => clearInterval(timer);
    }
  }, [activeTab, loadStats]);

  useEffect(() => {
    if (activeTab === 'cdk') {
      loadCdk(1);
    }
  }, [cdkFilterBatch, cdkFilterStatus, cdkFilterSearch]);

  useEffect(() => {
    if (activeTab === 'invitation') {
      loadInvitations(1);
    }
  }, [invFilterBatch, invFilterStatus, invFilterSearch]);

  // Refresh tasks whenever filters change in audit tab
  useEffect(() => {
    if (activeTab === 'audit') {
      loadTasks(1);
    }
  }, [filterUserId, filterType, filterModel, filterStatus]);

  // Handle jump from user table to audit
  const handleInspectUserCreations = (userId: number) => {
    setFilterUserId(userId);
    setFilterType('');
    setFilterModel('');
    setFilterStatus('');
    setSearchPrompt('');
    setActiveTab('audit');
  };

  // CDK Handlers
  const handleGenerateCdk = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingCdk(true);
    setCopiedBatchMsg(null);
    try {
      const res = await apiCdk.generate({
        count: Number(genCount),
        quota_points: Number(genPoints),
        batch_name: genBatchName.trim() || undefined,
        prefix: genPrefix.trim() || 'SBG'
      });
      alert(`🎉 成功批量生成 ${res.count} 个 CDK 卡密！\n批次: ${res.batch_name}\n包含算力: 单张 ${res.quota_points} 点`);
      setGenBatchName('');
      loadCdk(1);
    } catch (err: any) {
      alert(err.message || '生成卡密失败');
    } finally {
      setGeneratingCdk(false);
    }
  };

  const handleCopyAllUnused = async () => {
    setExportingRaw(true);
    setCopiedBatchMsg(null);
    try {
      const res = await apiCdk.exportRaw({
        batch_name: cdkFilterBatch || undefined,
        status: 'unused'
      });
      if (!res.raw_text || res.count === 0) {
        alert('当前筛选条件下没有未使用的卡密');
        return;
      }
      await navigator.clipboard.writeText(res.raw_text);
      setCopiedBatchMsg(`已一键复制全部 ${res.count} 个未使用的卡密到剪贴板（每行一个）！可直接去 cdk.linux.do 粘贴。`);
      setTimeout(() => setCopiedBatchMsg(null), 8000);
    } catch (err: any) {
      alert('复制失败: ' + (err.message || '请检查剪贴板权限'));
    } finally {
      setExportingRaw(false);
    }
  };

  const handleDeleteCdk = async (id: number) => {
    if (!confirm('确定要删除此卡密吗？（仅未被核销的卡密可以删除）')) return;
    try {
      await apiCdk.delete(id);
      loadCdk(cdkPage);
    } catch (err: any) {
      alert(err.message || '删除卡密失败');
    }
  };

  const handleCopySingleCode = async (id: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCdkId(id);
      setTimeout(() => setCopiedCdkId(null), 2000);
    } catch {
      // Fallback
    }
  };

  // ==================== Invitation Handlers ====================
  const handleGenerateInvitations = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingInv(true);
    setCopiedInvBatchMsg(null);
    try {
      const res = await apiInvitation.generate({
        count: Number(genInvCount),
        duration_days: Number(genInvDurationDays),
        batch_name: genInvBatchName.trim() || undefined,
        max_uses: Number(genInvMaxUses),
        reward_quota: 0,
        prefix: genInvPrefix.trim() || 'SBG'
      });
      alert(`🎉 成功批量生成 ${res.count} 个注册邀请码！\n批次: ${res.batch_name}\n会员时长: ${res.duration_days} 天\n单码可用: ${res.max_uses} 次`);
      setGenInvBatchName('');
      loadInvitations(1);
    } catch (err: any) {
      alert(err.message || '生成邀请码失败');
    } finally {
      setGeneratingInv(false);
    }
  };

  const handleUpdateUserVip = async (userId: number, data: {
    add_days?: number;
    set_days?: number;
    add_hours?: number;
    set_hours?: number;
    vip_expires_at?: string;
    is_permanent?: boolean;
    clear_vip?: boolean;
  }) => {
    setUpdatingVip(true);
    try {
      const res = await apiAdmin.updateUserVip(userId, data);
      alert(`✅ 会员状态与时长调整成功！\n${res.message}`);
      setVipManageUser(null);
      setCustomVipDate('');
      loadUsers(true);
    } catch (err: any) {
      alert(err.message || '调整会员时长失败');
    } finally {
      setUpdatingVip(false);
    }
  };

  const handleCopyAllUnusedInvitations = async () => {
    setExportingInvRaw(true);
    setCopiedInvBatchMsg(null);
    try {
      const res = await apiInvitation.exportRaw({
        batch_name: invFilterBatch || undefined,
        status: 'active'
      });
      if (!res.raw_text || res.count === 0) {
        alert('当前筛选条件下没有未使用的有效邀请码');
        return;
      }
      await navigator.clipboard.writeText(res.raw_text);
      setCopiedInvBatchMsg(`已一键复制全部 ${res.count} 个有效邀请码到剪贴板（每行一个）！可直接去论坛发帖分发。`);
      setTimeout(() => setCopiedInvBatchMsg(null), 8000);
    } catch (err: any) {
      alert('复制失败: ' + (err.message || '请检查剪贴板权限'));
    } finally {
      setExportingInvRaw(false);
    }
  };

  const handleDeleteInvitation = async (id: number) => {
    if (!confirm('确定要删除此邀请码吗？删除后将无法再用于注册。')) return;
    try {
      await apiInvitation.delete(id);
      loadInvitations(invPage);
    } catch (err: any) {
      alert(err.message || '删除邀请码失败');
    }
  };

  const handleCopySingleInvitation = async (id: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedInvId(id);
      setTimeout(() => setCopiedInvId(null), 2000);
    } catch {
      // Fallback
    }
  };

  // Provider Handlers
  const handleTestProvider = async (id: number) => {
    setTestingId(id);
    setTestResult(null);
    try {
      const res = await apiAdmin.testProvider(id);
      setTestResult({
        id,
        success: res.status === 'success',
        message: res.message
      });
    } catch (err: any) {
      setTestResult({ id, success: false, message: err.message || '测试失败' });
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteProvider = async (id: number) => {
    if (!confirm('确定要删除此供应商吗？')) return;
    try {
      await apiAdmin.deleteProvider(id);
      loadProviders();
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
    } catch (err: any) {
      alert(err.message || '删除失败');
    }
  };

  const handleCreateProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProvider.name || !newProvider.base_url || !newProvider.api_key) {
      alert('请填写完整的供应商信息');
      return;
    }
    const supported_models = newProvider.models_str.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      await apiAdmin.createProvider({
        name: newProvider.name,
        base_url: newProvider.base_url,
        api_key: newProvider.api_key,
        supported_models,
        priority: Number(newProvider.priority),
        is_active: newProvider.is_active,
        is_admin_only: newProvider.is_admin_only || newProvider.name.toLowerCase().includes('gemini2api')
      });
      setShowAddModal(false);
      setNewProvider({
        name: '',
        base_url: '',
        api_key: '',
        models_str: 'gpt-image-2, gpt-image-2.5-flare, gpt-image-2.5-sunburst, grok-imagine-image-2.0, grok-imagine-video',
        priority: 1,
        is_active: true,
        is_admin_only: false
      });
      loadProviders();
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
    } catch (err: any) {
      alert(err.message || '创建失败');
    }
  };

  const handleOpenEditProvider = (p: Provider) => {
    setEditingProvider(p);
    setEditProviderForm({
      name: p.name,
      base_url: p.base_url,
      api_key: '', // Empty means retain existing key in backend
      models_str: (p.supported_models || []).join(', '),
      priority: p.priority,
      is_active: p.is_active,
      is_admin_only: !!(p.is_admin_only || p.name.toLowerCase().includes('gemini2api'))
    });
  };

  const handleSaveEditProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProvider) return;
    if (!editProviderForm.name.trim() || !editProviderForm.base_url.trim()) {
      alert('请填写完整的供应商名称与接口地址');
      return;
    }
    const supported_models = editProviderForm.models_str.split(',').map((s) => s.trim()).filter(Boolean);
    if (supported_models.length === 0) {
      alert('请至少配置一个支持的模型');
      return;
    }
    setSavingEditProvider(true);
    try {
      const updateData: Partial<Provider> = {
        name: editProviderForm.name.trim(),
        base_url: editProviderForm.base_url.trim(),
        supported_models,
        priority: Number(editProviderForm.priority),
        is_active: editProviderForm.is_active,
        is_admin_only: editProviderForm.is_admin_only
      };
      if (editProviderForm.api_key.trim()) {
        updateData.api_key = editProviderForm.api_key.trim();
      }
      await apiAdmin.updateProvider(editingProvider.id, updateData);
      setEditingProvider(null);
      loadProviders();
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
    } catch (err: any) {
      alert(err.message || '更新供应商配置失败');
    } finally {
      setSavingEditProvider(false);
    }
  };

  const handleOpenFetchModels = async (p: Provider) => {
    setFetchModelsProvider(p);
    setFetchedData(null);
    setSelectedSyncModels([]);
    setSyncSuccessMsg(null);
    setShowOtherModels(false);
    await handleFetchModels(p.id);
  };

  const handleFetchModels = async (id: number) => {
    setFetchingModelsId(id);
    setSyncSuccessMsg(null);
    try {
      const res = await apiAdmin.fetchProviderModels(id);
      setFetchedData(res);
      if (res.status === 'success') {
        const generationModels = [...res.image_models, ...res.video_models];
        // Preselect popular chat models if present in other_models
        const chatMatches = res.other_models.filter(m => 
          m.includes('grok-chat-fast') || m.includes('grok-4.5-high') || m.includes('grok-4.7') || m.includes('grok-4.6')
        );
        const initialSelected = Array.from(new Set([...generationModels, ...chatMatches]));
        if (initialSelected.length > 0) {
          setSelectedSyncModels(initialSelected);
        } else if (res.all_models.length > 0) {
          setSelectedSyncModels(res.all_models.slice(0, 10));
        }
      }
    } catch (err: any) {
      setFetchedData({
        status: 'error',
        message: err.message || '拉取上游模型失败',
        total_count: 0,
        all_models: [],
        image_models: [],
        video_models: [],
        other_models: []
      });
    } finally {
      setFetchingModelsId(null);
    }
  };

  const handleSyncModels = async () => {
    if (!fetchModelsProvider) return;
    if (selectedSyncModels.length === 0) {
      alert('请至少勾选一个模型进行同步');
      return;
    }
    setSyncingModels(true);
    try {
      const res = await apiAdmin.syncProviderModels(fetchModelsProvider.id, selectedSyncModels);
      setSyncSuccessMsg(res.message);
      await loadProviders();
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
    } catch (err: any) {
      alert(err.message || '同步模型失败');
    } finally {
      setSyncingModels(false);
    }
  };

  const handleFetchAndFillInEdit = async () => {
    if (!editingProvider) return;
    setFetchingInEdit(true);
    try {
      const res = await apiAdmin.fetchProviderModels(editingProvider.id);
      if (res.status === 'success') {
        const genModels = [...res.image_models, ...res.video_models];
        if (genModels.length > 0) {
          setEditProviderForm(prev => ({
            ...prev,
            models_str: genModels.join(', ')
          }));
        } else if (res.all_models.length > 0) {
          setEditProviderForm(prev => ({
            ...prev,
            models_str: res.all_models.slice(0, 10).join(', ')
          }));
        }
        alert(`成功从上游检测到 ${res.total_count} 个模型！已自动填入生图/视频模型 (${genModels.length} 个)`);
      } else {
        alert(`拉取失败: ${res.message}`);
      }
    } catch (err: any) {
      alert(`拉取异常: ${err.message || '网络连接错误'}`);
    } finally {
      setFetchingInEdit(false);
    }
  };

  // User Handlers
  const handleSaveQuota = async (userId: number) => {
    try {
      await apiAdmin.updateUserQuota(userId, editQuotaVal);
      setEditingUserId(null);
      loadUsers();
    } catch (err: any) {
      alert(err.message || '更新配额失败');
    }
  };

  const handleSaveBonusQuota = async (userId: number) => {
    try {
      await apiAdmin.updateUserQuota(userId, undefined, editBonusVal);
      setEditingBonusUserId(null);
      loadUsers();
    } catch (err: any) {
      alert(err.message || '更新永久额度失败');
    }
  };

  const handleDeleteUser = async (userId: number) => {
    if (!confirm('确定要删除此用户及其所有历史任务吗？')) return;
    try {
      await apiAdmin.deleteUser(userId);
      loadUsers();
    } catch (err: any) {
      alert(err.message || '删除用户失败');
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetUser) return;
    if (resetNewPassword.length < 6) {
      setResetError('新密码长度不能少于 6 位');
      return;
    }
    setResetLoading(true);
    setResetError(null);
    setResetSuccess(null);
    try {
      const res = await apiAdmin.resetUserPassword(resetUser.id, resetNewPassword);
      setResetSuccess(res.message || `用户 ${resetUser.username} 的密码已成功重置！`);
      setResetNewPassword('');
      setTimeout(() => {
        setResetUser(null);
        setResetSuccess(null);
      }, 1500);
    } catch (err: any) {
      setResetError(err.message || '重置密码失败');
    } finally {
      setResetLoading(false);
    }
  };

  // Audit Handlers
  const handleDeleteTask = async (taskId: string) => {
    if (!confirm('【违规清理警告】确定要彻底删除该作品吗？\n将从服务器永久销毁该图片/视频文件并清除数据库记录！')) return;
    setDeletingId(taskId);
    try {
      await apiAdmin.deleteTask(taskId);
      setSelectedTaskIds((prev) => prev.filter((id) => id !== taskId));
      if (lightboxItem?.id === taskId) {
        setLightboxItem(null);
      }
      // Refresh current page
      loadTasks(tasksPage);
      loadStats(true);
    } catch (err: any) {
      alert(err.message || '删除作品失败');
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSelectTask = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const isAllCurrentPageSelected = tasks.length > 0 && tasks.every((t) => selectedTaskIds.includes(t.id));

  const toggleSelectAllCurrentTasks = () => {
    const currentPageIds = tasks.map((t) => t.id);
    if (isAllCurrentPageSelected) {
      setSelectedTaskIds((prev) => prev.filter((id) => !currentPageIds.includes(id)));
    } else {
      setSelectedTaskIds((prev) => Array.from(new Set([...prev, ...currentPageIds])));
    }
  };

  const selectFailedCurrentTasks = () => {
    const failedIds = tasks.filter((t) => t.status === 'failed').map((t) => t.id);
    if (failedIds.length === 0) {
      alert('当前页面没有生成失败的作品');
      return;
    }
    setSelectedTaskIds((prev) => Array.from(new Set([...prev, ...failedIds])));
  };

  const handleBatchDeleteTasks = async () => {
    if (selectedTaskIds.length === 0) return;
    if (!confirm(`【批量清理警告】确定要永久删除已选中的 ${selectedTaskIds.length} 件作品吗？\n这将从服务器物理磁盘彻底销毁对应的图片/视频文件并清除数据库记录，不可恢复！`)) return;
    setBatchDeletingTasks(true);
    try {
      const res = await apiAdmin.batchDeleteTasks(selectedTaskIds);
      setSelectedTaskIds([]);
      loadTasks(tasksPage);
      loadStats(true);
      alert(`✅ ${res.message || `已成功批量删除 ${selectedTaskIds.length} 件作品`}`);
    } catch (err: any) {
      alert(err.message || '批量删除作品失败');
    } finally {
      setBatchDeletingTasks(false);
    }
  };

  const handleCopyPrompt = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Settings Handlers
  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      await apiAdmin.updateSettings({
        default_daily_quota: Number(settings.default_daily_quota || 20),
        image_quota_cost: Number(settings.image_quota_cost || 1),
        video_quota_cost: Number(settings.video_quota_cost || 5),
        chat_quota_cost: Number(settings.chat_quota_cost || 0),
        default_chat_model: settings.default_chat_model || 'grok-chat-fast',
        text_to_image_model: settings.text_to_image_model || 'gpt-image-2',
        image_to_image_model: settings.image_to_image_model || 'gpt-image-2',
        default_video_model: settings.default_video_model || 'grok-imagine-video',
        allow_registration: settings.allow_registration === 'true',
        max_registered_users: Number(settings.max_registered_users || 0),
        linuxdo_enabled: settings.linuxdo_enabled === 'true',
        linuxdo_client_id: settings.linuxdo_client_id || '',
        linuxdo_client_secret: settings.linuxdo_client_secret || '',
        linuxdo_redirect_uri: settings.linuxdo_redirect_uri || window.location.origin + '/api/auth/callback/linuxdo',
        hidden_chat_models: JSON.stringify(hiddenChatModels),
        hidden_image_models: JSON.stringify(hiddenImageModels),
        hidden_video_models: JSON.stringify(hiddenVideoModels),
      });
      if (onSettingsUpdated) {
        onSettingsUpdated();
      }
      window.dispatchEvent(new CustomEvent('chat:reload-models'));
      alert('设置已成功保存！');
    } catch (err: any) {
      alert(err.message || '保存设置失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredUsers = users.filter((u) => {
    const matchName = u.username.toLowerCase().includes(userSearch.toLowerCase());
    if (!matchName) return false;
    if (userOnlineFilter === 'online') return !!u.is_online;
    if (userOnlineFilter === 'offline') return !u.is_online;
    return true;
  });

  return (
    <div className="max-w-7xl mx-auto py-4 space-y-6">
      {/* Header & Subtabs Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 glass-panel rounded-2xl p-5 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-600 to-indigo-700 flex items-center justify-center shadow-lg shadow-purple-600/30">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-white tracking-wide">suberguo 系统管控中枢</h2>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-mono bg-purple-500/20 text-purple-300 border border-purple-500/30">
                LIVE AUDIT
              </span>
            </div>
            <p className="text-xs text-slate-400">实时全站创作统计、用户额度监控、多媒体内容巡查与违规清理</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-900/90 p-1.5 rounded-xl border border-white/5">
          <button
            onClick={() => setActiveTab('overview')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'overview' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>数据看板</span>
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'users' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>用户监控</span>
            {users.length > 0 && (
              <span className="text-[10px] bg-slate-800 px-1.5 py-0.2 rounded-full text-slate-300 font-mono">
                {users.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('audit')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'audit' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>作品巡查</span>
            {tasksTotal > 0 && (
              <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.2 rounded-full font-mono">
                {tasksTotal}
              </span>
            )}
          </button>
          <button onClick={() => setActiveTab('access')}
            className={'px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ' + (activeTab === 'access' ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-white')}>
            IP 封禁 / 操作记录
          </button>
          <button
            onClick={() => setActiveTab('providers')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'providers' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>上游渠道</span>
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'settings' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>全局设置</span>
          </button>
          <button
            onClick={() => setActiveTab('cdk')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'cdk' ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-bold shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Ticket className="w-3.5 h-3.5" />
            <span>CDK 卡密</span>
            {cdkStats && cdkStats.total_unused > 0 && (
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                activeTab === 'cdk' ? 'bg-slate-950/30 text-slate-950 font-bold' : 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
              }`}>
                {cdkStats.total_unused}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('invitation')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'invitation' ? 'bg-gradient-to-r from-indigo-600 to-brand-600 text-white font-bold shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            <span>注册邀请码</span>
            {invStats && invStats.total_active > 0 && (
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                activeTab === 'invitation' ? 'bg-white/20 text-white font-bold' : 'bg-indigo-400/20 text-indigo-300 border border-indigo-400/30'
              }`}>
                {invStats.total_active}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('messages')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              activeTab === 'messages' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>用户私信</span>
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: OVERVIEW & STATS ==================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Top Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {/* Total Images */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <ImageIcon className="w-16 h-16 text-purple-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
                <span>生成图片总量</span>
              </div>
              <div className="text-2xl font-black text-white font-mono tracking-tight">
                {stats ? stats.total_images : '-'}
              </div>
              <div className="mt-2 text-[11px] text-purple-300 flex items-center gap-1 font-mono">
                <span>今日 +{stats ? stats.today_images : 0} 张</span>
              </div>
            </div>

            {/* Total Videos */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <VideoIcon className="w-16 h-16 text-indigo-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <VideoIcon className="w-3.5 h-3.5 text-indigo-400" />
                <span>生成视频总量</span>
              </div>
              <div className="text-2xl font-black text-white font-mono tracking-tight">
                {stats ? stats.total_videos : '-'}
              </div>
              <div className="mt-2 text-[11px] text-indigo-300 flex items-center gap-1 font-mono">
                <span>今日 +{stats ? stats.today_videos : 0} 部</span>
              </div>
            </div>

            {/* Active Tasks */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <Flame className="w-16 h-16 text-amber-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <Flame className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                <span>当前运行任务</span>
              </div>
              <div className="text-2xl font-black text-amber-300 font-mono tracking-tight">
                {stats ? stats.active_tasks : '-'}
              </div>
              <div className="mt-2 text-[11px] text-slate-400 flex items-center gap-1 font-mono">
                <span>排队/生成中</span>
              </div>
            </div>

            {/* Quota Spent */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <Sparkles className="w-16 h-16 text-emerald-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                <span>全站消耗额度</span>
              </div>
              <div className="text-2xl font-black text-white font-mono tracking-tight">
                {stats ? stats.total_quota_spent : '-'}
                <span className="text-xs font-normal text-slate-400 ml-1">点</span>
              </div>
              <div className="mt-2 text-[11px] text-emerald-300 flex items-center gap-1 font-mono">
                <span>今日消耗 {stats ? stats.today_quota_spent : 0} 点</span>
              </div>
            </div>

            {/* Total Bonus Quota Pool */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <Gift className="w-16 h-16 text-amber-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <Gift className="w-3.5 h-3.5 text-amber-400" />
                <span>永久额外算力存量</span>
              </div>
              <div className="text-2xl font-black text-amber-300 font-mono tracking-tight">
                {stats ? (stats.total_bonus_quota ?? 0) : '-'}
                <span className="text-xs font-normal text-slate-400 ml-1">点</span>
              </div>
              <div className="mt-2 text-[11px] text-amber-400/80 flex items-center gap-1 font-mono">
                <span>CDK 卡密管理</span>
              </div>
            </div>

            {/* Registered Users & Real-time Online */}
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                <Users className="w-16 h-16 text-cyan-400" />
              </div>
              <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5 mb-1">
                <Users className="w-3.5 h-3.5 text-cyan-400" />
                <span>注册用户 / 实时在线</span>
              </div>
              <div className="text-2xl font-black text-white font-mono tracking-tight flex items-baseline justify-between">
                <span>{stats ? stats.total_users : '-'}</span>
                {stats?.online_users !== undefined && (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5 shadow-sm shadow-emerald-500/10">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span>{stats.online_users} 在线</span>
                  </span>
                )}
              </div>
              <div className="mt-2 text-[11px] text-cyan-300 flex items-center justify-between font-mono">
                <span>平台已登记账户</span>
                {stats && stats.total_users > 0 && (
                  <span className="text-[10px] text-slate-400">
                    在线率 {Math.round(((stats.online_users || 0) / stats.total_users) * 100)}%
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Model Breakdown Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Image Models Breakdown */}
            <div className="glass-panel rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <div className="flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-purple-400" />
                  <h3 className="text-sm font-bold text-white">图片生成模型使用分布</h3>
                </div>
                <span className="text-xs text-slate-400 font-mono">
                  共 {stats?.image_models_usage?.reduce((acc, m) => acc + m.total_count, 0) || 0} 次调用
                </span>
              </div>

              <div className="space-y-3.5">
                {stats?.image_models_usage && stats.image_models_usage.length > 0 ? (
                  stats.image_models_usage.map((m) => {
                    const totalImg = stats.total_images || 1;
                    const pct = Math.round((m.total_count / totalImg) * 100);
                    return (
                      <div key={m.model} className="space-y-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="font-mono font-bold text-purple-300">{m.model}</span>
                          <span className="text-slate-400 font-mono">
                            {m.total_count} 次 ({pct}%) · 成功 {m.completed_count} / 失败 {m.failed_count}
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden border border-white/5">
                          <div
                            className="h-full bg-gradient-to-r from-purple-600 to-indigo-500 rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-6 text-xs text-slate-500">暂无图片生成调用记录</div>
                )}
              </div>
            </div>

            {/* Video Models Breakdown */}
            <div className="glass-panel rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <div className="flex items-center gap-2">
                  <VideoIcon className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-sm font-bold text-white">视频生成模型使用分布</h3>
                </div>
                <span className="text-xs text-slate-400 font-mono">
                  共 {stats?.video_models_usage?.reduce((acc, m) => acc + m.total_count, 0) || 0} 次调用
                </span>
              </div>

              <div className="space-y-3.5">
                {stats?.video_models_usage && stats.video_models_usage.length > 0 ? (
                  stats.video_models_usage.map((m) => {
                    const totalVid = stats.total_videos || 1;
                    const pct = Math.round((m.total_count / totalVid) * 100);
                    return (
                      <div key={m.model} className="space-y-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="font-mono font-bold text-indigo-300">{m.model}</span>
                          <span className="text-slate-400 font-mono">
                            {m.total_count} 次 ({pct}%) · 成功 {m.completed_count} / 失败 {m.failed_count}
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden border border-white/5">
                          <div
                            className="h-full bg-gradient-to-r from-indigo-600 to-cyan-500 rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-6 text-xs text-slate-500">暂无视频生成调用记录</div>
                )}
              </div>
            </div>
          </div>

          {/* Recent Realtime Stream */}
          <div className="glass-panel rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/5 pb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-400" />
                <h3 className="text-sm font-bold text-white">最近全站创作流 (实时)</h3>
              </div>
              <button
                onClick={() => loadStats(false)}
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
                <span>刷新</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              {stats?.recent_tasks && stats.recent_tasks.map((rt) => (
                <div key={rt.id} className="bg-slate-900/80 border border-white/5 rounded-xl p-3 space-y-2 relative group hover:border-purple-500/30 transition-all">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-purple-300 font-mono">
                      {rt.username}
                    </span>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded-full uppercase font-mono ${
                      rt.status === 'completed' ? 'bg-emerald-500/20 text-emerald-400' :
                      rt.status === 'processing' ? 'bg-amber-500/20 text-amber-400 animate-pulse' :
                      'bg-red-500/20 text-red-400'
                    }`}>
                      {rt.status}
                    </span>
                  </div>

                  <div className="aspect-video w-full rounded-lg overflow-hidden bg-black/50 relative flex items-center justify-center">
                    {rt.result_url ? (
                      rt.type === 'video' ? (
                        <video
                          src={`${rt.result_url}#t=0.001`}
                          poster={rt.result_url?.replace(/\.mp4$/i, '.jpg')}
                          className="w-full h-full object-cover pointer-events-none"
                          preload="auto"
                          muted
                          playsInline
                          autoPlay
                        />
                      ) : (
                        <img src={rt.result_url} alt="" className="w-full h-full object-cover" />
                      )
                    ) : (
                      <span className="text-[10px] text-slate-500 font-mono">{rt.type === 'video' ? '视频生成中' : '图片生成中'}</span>
                    )}
                    <span className="absolute bottom-1 right-1 text-[9px] bg-black/80 px-1 py-0.5 rounded text-slate-300 font-mono">
                      {rt.model}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-400 line-clamp-2" title={rt.prompt}>
                    {rt.prompt}
                  </p>

                  <div className="text-[10px] text-slate-500 font-mono flex justify-between items-center pt-1 border-t border-white/5">
                    <span>{formatAuditTime(rt.created_at)}</span>
                    <button
                      onClick={() => {
                        setFilterUserId('');
                        setSearchPrompt(rt.id);
                        setActiveTab('audit');
                      }}
                      className="text-purple-400 hover:underline"
                    >
                      巡查详情 &rarr;
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: USER MONITORING & QUOTA ==================== */}
      {activeTab === 'users' && (
        <div className="glass-panel rounded-2xl p-5 shadow-xl space-y-4">
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 border-b border-white/5 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">用户实时监控与配额分配</h3>
                <span className="text-[10px] bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full font-mono">
                  共 {users.length} 位用户
                </span>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full font-mono flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {users.filter(u => u.is_online).length} 人在线
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                可实时巡查每个用户的在线状态、生图/视频产出、点数消耗及今日剩余额度
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Online Filter Buttons */}
              <div className="flex items-center bg-slate-900/80 border border-white/10 rounded-xl p-0.5 text-xs">
                <button
                  onClick={() => setUserOnlineFilter('all')}
                  className={`px-2 py-1 rounded-lg transition-colors text-[11px] ${
                    userOnlineFilter === 'all'
                      ? 'bg-purple-600 text-white font-medium shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  全部 ({users.length})
                </button>
                <button
                  onClick={() => setUserOnlineFilter('online')}
                  className={`px-2 py-1 rounded-lg transition-colors text-[11px] flex items-center gap-1 ${
                    userOnlineFilter === 'online'
                      ? 'bg-emerald-600 text-white font-medium shadow-sm'
                      : 'text-slate-400 hover:text-emerald-300'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  仅看在线 ({users.filter(u => u.is_online).length})
                </button>
                <button
                  onClick={() => setUserOnlineFilter('offline')}
                  className={`px-2 py-1 rounded-lg transition-colors text-[11px] ${
                    userOnlineFilter === 'offline'
                      ? 'bg-slate-700 text-white font-medium shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  离线 ({users.filter(u => !u.is_online).length})
                </button>
              </div>

              {/* Auto Refresh Toggle */}
              <button
                onClick={() => setAutoRefreshUsers(!autoRefreshUsers)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs transition-all ${
                  autoRefreshUsers
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-slate-900/60 border-white/10 text-slate-500 hover:text-slate-300'
                }`}
                title={autoRefreshUsers ? '点击暂停 10 秒自动刷新' : '点击开启 10 秒自动刷新'}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${autoRefreshUsers ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                <span className="text-[11px] font-mono">{autoRefreshUsers ? '10s轮询开' : '自动刷新关'}</span>
              </button>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="搜索用户名..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="bg-slate-900/80 border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500 w-32 sm:w-44"
                />
              </div>

              <button
                onClick={() => loadUsers(false)}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                title="手动刷新用户列表"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1150px] lg:min-w-full whitespace-nowrap text-left text-xs">
              <thead className="text-slate-400 bg-slate-900/60 uppercase text-[10px]">
                <tr>
                  <th className="p-3">ID</th>
                  <th className="p-3">用户名</th>
                  <th className="p-3">在线状态 / 最近活跃</th>
                  <th className="p-3">登录 IP / 账号状态</th>
                  <th className="p-3">权限身份</th>
                  <th className="p-3">会员状态 / 有效期</th>
                  <th className="p-3">会员类型</th>
                  <th className="p-3">累计图片</th>
                  <th className="p-3">累计视频</th>
                  <th className="p-3">累计消耗</th>
                  <th className="p-3">注册时间</th>
                  <th className="p-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="p-3 font-mono text-slate-500">{u.id}</td>
                    <td className="p-3 font-semibold text-slate-200">
                      <div className="flex items-center gap-1.5">
                        <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-purple-500/30 to-indigo-500/30 flex items-center justify-center font-bold text-purple-300 text-[10px]">
                          {u.username[0]?.toUpperCase()}
                        </div>
                        <span>{u.username}</span>
                      </div>
                    </td>
                    <td className="p-3">
                      {u.online_status === 'online' ? (
                        <div className="flex items-center gap-1.5">
                          <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                          </span>
                          <span className="text-emerald-400 font-semibold text-[11px]">在线</span>
                          <span className="text-slate-500 text-[10px] font-mono">
                            ({u.last_active_seconds_ago !== null && u.last_active_seconds_ago < 30 ? '刚刚' : `${u.last_active_seconds_ago ?? 0}秒前`})
                          </span>
                        </div>
                      ) : u.online_status === 'away' ? (
                        <div className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-amber-400"></span>
                          <span className="text-amber-400 font-medium text-[11px]">暂离</span>
                          <span className="text-slate-500 text-[10px] font-mono">
                            ({Math.round((u.last_active_seconds_ago || 0) / 60)}分前)
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                          <span className="h-2 w-2 rounded-full bg-slate-600"></span>
                          <span>离线</span>
                          {u.last_active_at ? (
                            <span className="text-[10px] text-slate-400 font-mono" title={u.last_active_at}>
                              ({formatTimeAgo(u.last_active_seconds_ago, u.last_active_at)})
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-500">从未上线</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <button type="button" onClick={() => setInspectUser(u)} className="text-left" title="查看聊天记录、登录历史或封禁账号">
                        <span className="block font-mono text-xs text-slate-300">{u.last_login_ip || '暂无登录 IP'}</span>
                        <span className="block text-[10px] text-slate-500">{formatAuditTime(u.last_login_at)}</span>
                        <span className={u.is_banned ? 'text-xs text-red-300' : 'text-xs text-emerald-400'}>{u.is_banned ? '账号已封禁' : '账号正常'}</span>
                      </button>
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${u.role === 'admin' ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30' : 'bg-slate-800 text-slate-400'}`}>
                        {u.role === 'admin' ? '管理员' : '普通用户'}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-col gap-1.5">
                        {u.role === 'admin' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1 w-fit">
                            👑 永久有效 (超级管理员)
                          </span>
                        ) : u.is_vip ? (
                          <div>
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1 w-fit">
                              ⚡ VIP 有效 · {u.vip_remaining_label || '-'}
                            </span>
                            <span className="block text-[10px] text-slate-400 mt-0.5 font-mono">
                              到期: {u.vip_expires_at?.slice(0, 16) || '-'}
                            </span>
                          </div>
                        ) : (
                          <div>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1 w-fit">
                              ⚠️ 会员已到期 / 未开通
                            </span>
                            {u.vip_expires_at && (
                              <span className="block text-[10px] text-slate-500 mt-0.5 font-mono">
                                于 {u.vip_expires_at?.slice(0, 16)} 到期
                              </span>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setVipManageUser(u)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold shadow-md shadow-indigo-600/30 flex items-center gap-1.5 w-fit transition-all cursor-pointer hover:scale-[1.02] active:scale-95"
                          title="设置该用户会员时长（支持任意天数/小时）"
                        >
                          <Crown className="w-3.5 h-3.5 text-amber-300" />
                          <span>设置会员时长</span>
                        </button>
                      </div>
                    </td>
                    <td className="p-3">
                      <span className="text-slate-300 font-medium text-xs">
                        {u.vip_type || (u.role === 'admin' ? '系统管理员' : '普通用户')}
                      </span>
                    </td>
                    <td className="p-3 text-slate-300 font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20">
                        {u.image_count} 张
                      </span>
                    </td>
                    <td className="p-3 text-slate-300 font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
                        {u.video_count} 部
                      </span>
                    </td>
                    <td className="p-3 text-slate-400 font-mono">{u.total_quota_spent} 点</td>
                    <td className="p-3 text-slate-400 text-[11px] font-mono">{formatAuditTime(u.created_at).slice(0, 10)}</td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => handleInspectUserCreations(u.id)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600 text-purple-300 hover:text-white text-[11px] font-medium border border-purple-500/30 transition-all"
                          title="查看该用户生成的所有图片与视频"
                        >
                          <Eye className="w-3 h-3" />
                          <span>巡查作品</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setVipManageUser(u)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white text-[11px] font-medium border border-indigo-500/30 transition-all"
                          title="调整该用户会员时长"
                        >
                          <Crown className="w-3 h-3" />
                          <span>会员时长</span>
                        </button>
                        <button type="button" onClick={() => setInspectUser(u)}
                          className="px-2 py-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 text-[11px] whitespace-nowrap">
                          聊天 / 登录 / 封禁
                        </button>
                        <button
                          onClick={() => {
                            setResetUser({ id: u.id, username: u.username });
                            setResetNewPassword('');
                            setResetError(null);
                            setResetSuccess(null);
                          }}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-white text-[11px] font-medium border border-amber-500/30 transition-all"
                          title="管理员重置该用户密码"
                        >
                          <Key className="w-3 h-3" />
                          <span>重置密码</span>
                        </button>
                        {u.role !== 'admin' && (
                          <button
                            onClick={() => handleDeleteUser(u.id)}
                            className="p-1 rounded-lg hover:bg-red-500/20 text-slate-500 hover:text-red-400 transition-colors"
                            title="删除用户"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: CONTENT AUDIT & MODERATION ==================== */}
      {activeTab === 'audit' && (
        <div className="space-y-5">
          {/* Audit Filter Toolbar */}
          <div className="glass-panel rounded-2xl p-4 shadow-xl space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Eye className="w-4 h-4 text-purple-400" />
                <h3 className="text-sm font-bold text-white">全站作品内容巡查与违规清理</h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                  匹配 {tasksTotal} 件作品
                </span>
                {selectedTaskIds.length > 0 && (
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 font-bold">
                    已选中 {selectedTaskIds.length} 件作品
                  </span>
                )}
              </div>

              {/* Action & Batch Management Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleSelectAllCurrentTasks}
                  disabled={tasks.length === 0}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer disabled:opacity-40 ${
                    isAllCurrentPageSelected
                      ? 'bg-purple-600 text-white border-purple-400 shadow-md shadow-purple-600/30'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-white/10'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isAllCurrentPageSelected ? '取消本页全选' : '一键全选本页'}</span>
                </button>

                <button
                  type="button"
                  onClick={selectFailedCurrentTasks}
                  disabled={tasks.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                  title="快速勾选当前页所有生成失败的作品"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>勾选本页失败作品</span>
                </button>

                {selectedTaskIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedTaskIds([])}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>清空已选</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleBatchDeleteTasks}
                  disabled={selectedTaskIds.length === 0 || batchDeletingTasks}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:bg-red-950/40 disabled:text-red-400/50 disabled:border-red-500/20 text-white text-xs font-bold border border-red-500 shadow-lg shadow-red-600/25 transition-all cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{batchDeletingTasks ? '正在批量删除...' : `批量删除 (${selectedTaskIds.length})`}</span>
                </button>

                {(filterUserId !== '' || filterType || filterModel || filterStatus || searchPrompt) && (
                  <button
                    onClick={() => {
                      setFilterUserId('');
                      setFilterType('');
                      setFilterModel('');
                      setFilterStatus('');
                      setSearchPrompt('');
                    }}
                    className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-purple-300 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>重置筛选</span>
                  </button>
                )}
                <button
                  onClick={() => loadTasks(tasksPage)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingTasks ? 'animate-spin' : ''}`} />
                  <span>刷新</span>
                </button>
              </div>
            </div>

            {/* Filter Controls Row */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
              {/* User filter */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">创作者</label>
                <select
                  value={filterUserId}
                  onChange={(e) => setFilterUserId(e.target.value ? Number(e.target.value) : '')}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="">全部创作者</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.username} (ID:{u.id})
                    </option>
                  ))}
                </select>
              </div>

              {/* Media Type filter */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">作品类型</label>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="">全部类型 (图/视频)</option>
                  <option value="image">仅图片作品</option>
                  <option value="video">仅视频作品</option>
                </select>
              </div>

              {/* Model filter */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">生成模型</label>
                <select
                  value={filterModel}
                  onChange={(e) => setFilterModel(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-white font-mono focus:outline-none focus:border-purple-500"
                >
                  <option value="">全部生成模型</option>
                  {allProviderModels.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>

              {/* Status filter */}
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">运行状态</label>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="">全部状态</option>
                  <option value="completed">生成成功 (Completed)</option>
                  <option value="processing">生成中 (Processing)</option>
                  <option value="failed">生成失败 (Failed)</option>
                </select>
              </div>

              {/* Search prompt */}
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <label className="text-[11px] text-slate-400">提示词 / 任务ID</label>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    loadTasks(1);
                  }}
                  className="relative"
                >
                  <input
                    type="text"
                    placeholder="输入关键词并回车..."
                    value={searchPrompt}
                    onChange={(e) => setSearchPrompt(e.target.value)}
                    className="w-full bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 pr-7 text-white placeholder:text-slate-500 focus:outline-none focus:border-purple-500"
                  />
                  <button
                    type="submit"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    <Search className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </div>
          </div>

          {/* Media Grid Cards */}
          {loadingTasks ? (
            <div className="flex flex-col items-center justify-center py-24 text-slate-400 space-y-3">
              <RefreshCw className="w-8 h-8 animate-spin text-purple-400" />
              <span className="text-xs">正在实时加载巡查数据...</span>
            </div>
          ) : tasks.length === 0 ? (
            <div className="glass-panel rounded-2xl p-12 text-center text-slate-400 space-y-2">
              <Eye className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">未找到符合条件的作品</p>
              <p className="text-xs text-slate-500">可调整筛选条件或重置筛选</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {tasks.map((item) => {
                const isSelected = selectedTaskIds.includes(item.id);
                return (
                <div
                  key={item.id}
                  className={`glass-card rounded-2xl overflow-hidden flex flex-col border transition-all group ${
                    isSelected
                      ? 'border-purple-500 ring-2 ring-purple-500/40 bg-purple-950/15'
                      : 'border-white/5 hover:border-purple-500/40'
                  }`}
                >
                  {/* Card Header: Checkbox, User & Model Pill */}
                  <div
                    onClick={() => toggleSelectTask(item.id)}
                    className="p-3 bg-slate-900/60 border-b border-white/5 flex items-center justify-between text-xs cursor-pointer select-none hover:bg-slate-800/60 transition-colors"
                  >
                    <div className="flex items-center gap-2 overflow-hidden">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectTask(item.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="w-4 h-4 rounded border-white/20 bg-slate-900 text-purple-600 focus:ring-purple-500 cursor-pointer accent-purple-500 shrink-0"
                      />
                      <div className="w-5 h-5 rounded-full bg-purple-500/20 flex items-center justify-center text-[10px] font-bold text-purple-300 shrink-0">
                        {item.username[0]?.toUpperCase()}
                      </div>
                      <span className="font-semibold text-slate-200 truncate">{item.username}</span>
                    </div>

                    <div className="flex items-center gap-1">
                      <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                        item.type === 'video' ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                      }`}>
                        {item.type === 'video' ? '视频' : '图片'}
                      </span>
                      <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded-full ${
                        item.status === 'completed' ? 'bg-emerald-500/20 text-emerald-400' :
                        item.status === 'processing' ? 'bg-amber-500/20 text-amber-400 animate-pulse' :
                        'bg-red-500/20 text-red-400'
                      }`}>
                        {item.status === 'completed' ? '成功' : item.status === 'processing' ? '生成中' : '失败'}
                      </span>
                    </div>
                  </div>

                  {/* Media Visual Preview */}
                  <div className="aspect-video w-full bg-black/70 relative overflow-hidden flex items-center justify-center group-hover:shadow-inner">
                    {item.result_url ? (
                      item.type === 'video' ? (
                        <div className="w-full h-full relative">
                          <video
                            src={`${item.result_url}#t=0.001`}
                            poster={item.result_url?.replace(/\.mp4$/i, '.jpg')}
                            className="w-full h-full object-cover"
                            preload="auto"
                            controls
                            playsInline
                          />
                          <button
                            onClick={() => setLightboxItem(item)}
                            className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 hover:bg-black/90 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity"
                            title="全屏巡查播放"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div
                          className="w-full h-full cursor-pointer relative"
                          onClick={() => setLightboxItem(item)}
                        >
                          <img
                            src={item.result_url}
                            alt={item.prompt}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                            loading="lazy"
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                            <span className="text-xs text-white font-medium flex items-center gap-1 bg-black/70 px-2.5 py-1 rounded-lg backdrop-blur-sm">
                              <Maximize2 className="w-3.5 h-3.5" />
                              <span>高清大图</span>
                            </span>
                          </div>
                        </div>
                      )
                    ) : item.status === 'processing' ? (
                      <div className="text-center p-4 space-y-2">
                        <RefreshCw className="w-6 h-6 animate-spin text-amber-400 mx-auto" />
                        <span className="text-[11px] text-amber-300 font-mono">正在生成中 ({item.progress}%)</span>
                      </div>
                    ) : (
                      <div className="text-center p-4 space-y-1">
                        <AlertTriangle className="w-6 h-6 text-red-400 mx-auto" />
                        <span className="text-[11px] text-red-300 font-mono">生成失败</span>
                        {item.error_message && (
                          <p className="text-[10px] text-slate-500 line-clamp-2 max-w-[200px]">
                            {item.error_message}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Model Pill over media */}
                    <span className="absolute bottom-2 left-2 text-[10px] font-mono px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm text-slate-200 border border-white/10">
                      {item.model}
                    </span>
                  </div>

                  {/* Card Body: Prompt & Details */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                        <span>耗时消耗: {item.quota_spent} 点</span>
                        <span title="北京时间">{formatAuditTime(item.created_at)}</span>
                      </div>
                      <p
                        className="text-xs text-slate-300 line-clamp-3 leading-relaxed"
                        title={item.prompt}
                      >
                        {item.prompt}
                      </p>
                      {item.has_reference_image ? <button type="button" onClick={() => setReferenceTask(item)}
                        className="text-xs text-cyan-300 underline underline-offset-4">查看上传参考图</button> :
                        <span className="block text-[10px] text-slate-500">未使用或未保存参考图</span>}
                    </div>

                    {/* Bottom Actions Toolbar */}
                    <div className="pt-2.5 border-t border-white/5 flex items-center justify-between gap-1 text-xs">
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleCopyPrompt(item.id, item.prompt)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] transition-colors"
                          title="复制提示词"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-400" />
                          )}
                          <span>{copiedId === item.id ? '已复制' : '复制词'}</span>
                        </button>

                        {item.result_url && (
                          <button
                            onClick={() => downloadMedia(item.result_url!, `${item.id}.${item.type === 'video' ? 'mp4' : 'png'}`)}
                            className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                            title="下载原片"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {/* Admin Content Deletion (Violation cleaner) */}
                      <button
                        onClick={() => handleDeleteTask(item.id)}
                        disabled={deletingId === item.id}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-500/10 hover:bg-red-600 text-red-400 hover:text-white text-[11px] font-medium border border-red-500/20 transition-all"
                        title="违规清理：永久删除此作品及服务器磁盘文件"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>违规删除</span>
                      </button>
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {tasksTotal > tasksPageSize && (
            <div className="glass-panel rounded-xl p-3 flex items-center justify-between text-xs">
              <span className="text-slate-400 font-mono">
                第 {tasksPage} 页 / 共 {Math.ceil(tasksTotal / tasksPageSize)} 页 (共 {tasksTotal} 件作品)
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => loadTasks(tasksPage - 1)}
                  disabled={tasksPage <= 1}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 disabled:opacity-40 hover:bg-slate-700 text-slate-300 font-medium transition-colors"
                >
                  上一页
                </button>
                <button
                  onClick={() => loadTasks(tasksPage + 1)}
                  disabled={tasksPage >= Math.ceil(tasksTotal / tasksPageSize)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 disabled:opacity-40 hover:bg-slate-700 text-slate-300 font-medium transition-colors"
                >
                  下一页
                </button>
              </div>
            </div>
          )}

          {/* Lightbox Modal for High-Res Inspection */}
          {lightboxItem && (
            <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4">
              <div className="max-w-5xl w-full max-h-[90vh] bg-slate-900 border border-white/10 rounded-2xl overflow-hidden flex flex-col md:flex-row shadow-2xl relative">
                {/* Close Button */}
                <button
                  onClick={() => setLightboxItem(null)}
                  className="absolute top-3 right-3 z-20 p-2 rounded-xl bg-black/60 hover:bg-black/90 text-white backdrop-blur-sm transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>

                {/* Media Stage */}
                <div className="flex-1 bg-black flex items-center justify-center min-h-[300px] md:min-h-[500px] p-2 relative">
                  {lightboxItem.result_url ? (
                    lightboxItem.type === 'video' ? (
                      <video
                        src={lightboxItem.result_url}
                        poster={lightboxItem.result_url?.replace(/\.mp4$/i, '.jpg')}
                        className="max-h-[80vh] max-w-full rounded-lg"
                        controls
                        autoPlay
                        playsInline
                      />
                    ) : (
                      <img
                        src={lightboxItem.result_url}
                        alt={lightboxItem.prompt}
                        className="max-h-[80vh] max-w-full object-contain rounded-lg"
                      />
                    )
                  ) : (
                    <span className="text-slate-500 font-mono">未生成或已损坏</span>
                  )}
                </div>

                {/* Inspection Info Drawer */}
                <div className="w-full md:w-80 p-5 bg-slate-900 border-t md:border-t-0 md:border-l border-white/10 flex flex-col justify-between space-y-4 overflow-y-auto">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-purple-600/30 flex items-center justify-center text-xs font-bold text-purple-300">
                        {lightboxItem.username[0]?.toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">{lightboxItem.username}</div>
                        <div className="text-[10px] text-slate-400 font-mono">任务ID: {lightboxItem.id}</div>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between py-1 border-b border-white/5">
                        <span className="text-slate-400">使用模型</span>
                        <span className="font-mono text-purple-300 font-bold">{lightboxItem.model}</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-white/5">
                        <span className="text-slate-400">创作类型</span>
                        <span className="font-mono text-slate-200 uppercase">{lightboxItem.type}</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-white/5">
                        <span className="text-slate-400">消耗额度</span>
                        <span className="font-mono text-emerald-400">{lightboxItem.quota_spent} 点</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-white/5">
                        <span className="text-slate-400">生成时间</span>
                        <span className="font-mono text-slate-400 text-[11px]" title="按本机时区显示">{formatAuditTime(lightboxItem.created_at)}</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {lightboxItem.has_reference_image && <button type="button" onClick={() => setReferenceTask(lightboxItem)}
                        className="mb-3 block rounded-lg bg-cyan-500/10 px-3 py-2 text-xs text-cyan-300">查看上传参考图</button>}
                      <span className="text-xs font-semibold text-slate-300">完整提示词 (Prompt)</span>
                      <div className="bg-slate-950 p-3 rounded-xl border border-white/5 text-xs text-slate-300 font-sans leading-relaxed max-h-48 overflow-y-auto select-all">
                        {lightboxItem.prompt}
                      </div>
                    </div>
                  </div>

                  {/* Actions in Lightbox */}
                  <div className="space-y-2 pt-2 border-t border-white/10">
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleCopyPrompt(lightboxItem.id, lightboxItem.prompt)}
                        className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedId === lightboxItem.id ? '已复制' : '复制词'}</span>
                      </button>

                      {lightboxItem.result_url && (
                        <button
                          onClick={() => downloadMedia(lightboxItem.result_url!, `${lightboxItem.id}.${lightboxItem.type === 'video' ? 'mp4' : 'png'}`)}
                          className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>下载原片</span>
                        </button>
                      )}
                    </div>

                    <button
                      onClick={() => handleDeleteTask(lightboxItem.id)}
                      className="w-full py-2.5 rounded-xl bg-red-600/90 hover:bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-red-600/30 transition-all"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>违规彻底清理与删除</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'access' && <AdminAccessPanel />}
      {inspectUser && <AdminUserAudit key={inspectUser.id} user={users.find(u => u.id === inspectUser.id) || inspectUser}
        onClose={() => setInspectUser(null)} onChanged={() => { void loadUsers(true); }} onOpenVip={(u) => setVipManageUser(u)} />}
      {referenceTask && <AdminReferencePreview key={referenceTask.id} task={referenceTask} onClose={() => setReferenceTask(null)} />}

      {/* ==================== TAB 4: PROVIDERS ==================== */}
      {activeTab === 'providers' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <span className="text-xs text-slate-400">支持接入任意 OpenAI 兼容的 API 供应商（如 grok2api、New-API、One-API、第三方中转等）</span>
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold shadow-md shadow-purple-600/30 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>添加上游供应商</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {providers.map((p) => (
              <div key={p.id} className="glass-card rounded-xl p-5 space-y-4 relative">
                <div className="flex items-start justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-white">{p.name}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${p.is_active ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'}`}>
                        {p.is_active ? '启用中' : '已停用'}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">优先级 {p.priority}</span>
                      {(p.is_admin_only || p.name.toLowerCase().includes('gemini2api')) && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1">
                          🔒 仅管理员可见
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 flex items-center gap-1 font-mono">
                      <LinkIcon className="w-3 h-3 text-slate-500" />
                      <span>{p.base_url}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenEditProvider(p)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-purple-400 hover:bg-purple-500/10 transition-colors"
                      title="修改供应商配置"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteProvider(p.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                      title="删除供应商"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Key Masked */}
                <div className="flex items-center gap-2 text-xs text-slate-400 bg-slate-900/60 px-3 py-1.5 rounded-lg border border-white/5 font-mono">
                  <Key className="w-3.5 h-3.5 text-slate-500" />
                  <span>{p.api_key.slice(0, 8)}••••••••••••{p.api_key.slice(-6)}</span>
                </div>

                {/* Supported Models */}
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-400">绑定的生成模型:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {p.supported_models.map((m) => (
                      <span key={m} className="px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 border border-purple-500/20 text-[11px] font-mono">
                        {m}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Actions: Test Connection & Fetch/Sync Models */}
                <div className="pt-2 border-t border-white/5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleTestProvider(p.id)}
                      disabled={testingId === p.id}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-white/5 transition-colors"
                    >
                      <RefreshCw className={`w-3 h-3 ${testingId === p.id ? 'animate-spin' : ''}`} />
                      <span>测试连通性</span>
                    </button>

                    <button
                      onClick={() => handleOpenFetchModels(p)}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 text-xs font-medium border border-purple-500/30 transition-colors"
                      title="从上游接口拉取所有真实模型并检测生图/视频模型"
                    >
                      <Sparkles className="w-3 h-3 text-purple-400" />
                      <span>拉取与同步模型</span>
                    </button>
                  </div>

                  {testResult && testResult.id === p.id && (
                    <span className={`text-[11px] flex items-center gap-1 ${testResult.success ? 'text-emerald-400' : 'text-red-400'}`}>
                      {testResult.success ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                      <span>{testResult.message}</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 5: SETTINGS ==================== */}
      {activeTab === 'settings' && (
        <div className="glass-panel rounded-2xl p-6 shadow-xl max-w-2xl space-y-6">
          <div className="border-b border-white/5 pb-4">
            <h3 className="text-sm font-bold text-slate-200">全局生成与额度参数</h3>
            <p className="text-xs text-slate-400">调整注册默认额度与每种创作类型的消耗点数</p>
          </div>

          <div className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="text-slate-300 font-medium">新注册用户默认每日额度 (点)</label>
              <input
                type="number"
                value={settings.default_daily_quota || '20'}
                onChange={(e) => setSettings({ ...settings, default_daily_quota: e.target.value })}
                className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200"
              />
              <span className="text-[11px] text-slate-500">新用户注册成功后，每天自动获得的可用点数（默认: 20 点）</span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">单张图片消耗 (点)</label>
                <input
                  type="number"
                  value={settings.image_quota_cost || '1'}
                  onChange={(e) => setSettings({ ...settings, image_quota_cost: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">单个视频消耗 (点)</label>
                <input
                  type="number"
                  value={settings.video_quota_cost || '5'}
                  onChange={(e) => setSettings({ ...settings, video_quota_cost: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">单次对话消耗 (点)</label>
                <input
                  type="number"
                  value={settings.chat_quota_cost ?? '0'}
                  onChange={(e) => setSettings({ ...settings, chat_quota_cost: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200"
                />
                <span className="text-[10px] text-slate-500 block">0 为免费畅聊</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300 font-medium">全局 AI 对话默认模型 (由管理员指定)</label>
              <select
                value={settings.default_chat_model || 'grok-chat-fast'}
                onChange={(e) => setSettings({ ...settings, default_chat_model: e.target.value })}
                className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200 font-mono focus:outline-none focus:border-purple-500 cursor-pointer"
              >
                <option value="grok-chat-fast">Grok 极速创想 (grok-chat-fast · 极速响应与灵感构思)</option>
                <option value="grok-4.6-high">Grok 4.6 深度思考 (grok-4.6-high · 顶尖高阶推理)</option>
                <option value="grok-4.20-0309-reasoning">Grok 4.20 最新强推 (grok-4.20-0309-reasoning · 超强逻辑与思维链)</option>
                <option value="gpt-5-4-t-mini">GPT 深度智脑 (gpt-5-4-t-mini · 深度逻辑推理与跨境文案)</option>
                <option value="grok-4.5">Grok 4.5 旗舰模型 (grok-4.5 · 深度推理)</option>
              </select>
              <span className="text-[11px] text-slate-500">
                用户前端对话界面已隐藏模型选择框，全站所有用户的 AI 对话统一调用此模型
              </span>
            </div>

            {/* Independent models for text-to-image and image-to-image. */}
            <div className="space-y-2 p-3.5 rounded-xl bg-purple-950/20 border border-purple-500/20">
              <h3 className="text-purple-300 font-medium flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-purple-400" />全局图片默认模型（按生成方式分别设置）
              </h3>
              {([
                ['text_to_image_model', '文生图模型', '无参考图时使用'],
                ['image_to_image_model', '图生图模型', '有参考图时使用'],
              ] as const).map(([key, label, hint]) => {
                const selectable = Array.from(new Set([...allImageModels, settings[key]].filter(Boolean) as string[]));
                return (
                  <div key={key} className="space-y-1.5">
                    <label htmlFor={key} className="block text-purple-200 font-medium">{label}</label>
                    <select id={key}
                      value={settings[key] || (allImageModels[0] || 'gpt-image-2')}
                      onChange={e => setSettings({ ...settings, [key]: e.target.value })}
                      className="w-full bg-slate-900 border border-purple-500/30 rounded-xl p-2.5 text-purple-200 focus:outline-none focus:border-purple-500 cursor-pointer"
                    >
                      {selectable.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400">{hint}</p>
                  </div>
                );
              })}
              <p className="text-[11px] text-slate-400 leading-relaxed">作为文生图、图生图的默认模型；所有用户均可自行选择，用户选择优先。请先配置对应模型的可用供应商，调用失败不会自动切换到另一模型。</p>
            </div>

            {/* Global default video model */}
            <div className="space-y-2 p-3.5 rounded-xl bg-purple-950/20 border border-purple-500/20">
              <h3 className="text-purple-300 font-medium flex items-center gap-1.5">
                <VideoIcon className="w-3.5 h-3.5 text-purple-400" />全局视频默认模型
              </h3>
              <div className="space-y-1.5">
                <label htmlFor="default_video_model" className="block text-purple-200 font-medium">默认视频模型</label>
                <select id="default_video_model"
                  value={settings.default_video_model || (allVideoModels[0] || 'grok-imagine-video')}
                  onChange={e => setSettings({ ...settings, default_video_model: e.target.value })}
                  className="w-full bg-slate-900 border border-purple-500/30 rounded-xl p-2.5 text-purple-200 focus:outline-none focus:border-purple-500 cursor-pointer"
                >
                  {Array.from(new Set([...allVideoModels, settings.default_video_model].filter(Boolean) as string[])).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-400">作为用户生成视频时的默认模型；随配置的上游 API 渠道自动更新。</p>
              </div>
            </div>

            {/* Model Visibility & Hide Management (Independent per studio) */}
            <div className="space-y-3.5 p-4 rounded-xl bg-slate-900/90 border border-purple-500/30 shadow-lg shadow-purple-950/20">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Eye className="w-4 h-4 text-purple-400" />
                      <span>模型展示与隐藏管理 (按版块独立控制)</span>
                    </h3>
                    {savingVisibility && (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 animate-pulse border border-purple-500/30 font-medium">
                        <RefreshCw className="w-3 h-3 animate-spin" /> 正在同步至用户端...
                      </span>
                    )}
                    {visibilityFeedback && (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-medium">
                        <Check className="w-3 h-3" /> {visibilityFeedback}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    点击按钮会<span className="text-purple-300 font-semibold">实时自动保存并立即同步至用户端</span>。隐藏后，用户在对应版块中无法看到且无法调用该模型。
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!!savingVisibility}
                    onClick={handleSaveAllVisibility}
                    className="px-3 py-1.5 rounded-xl bg-purple-600/80 hover:bg-purple-600 text-white text-xs font-semibold shadow-sm transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                    title="立即保存并同步所有版块的可见性配置"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>立即保存所有可见性</span>
                  </button>

                  {/* Studio Selector Tabs */}
                  <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-white/10 shrink-0">
                    <button
                      type="button"
                      onClick={() => setVisibilityTab('chat')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                        visibilityTab === 'chat'
                          ? 'bg-purple-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>AI 对话 ({allChatModels.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibilityTab('image')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                        visibilityTab === 'image'
                          ? 'bg-purple-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>图片工坊 ({allImageModels.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibilityTab('video')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                        visibilityTab === 'video'
                          ? 'bg-purple-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <VideoIcon className="w-3.5 h-3.5" />
                      <span>视频工坊 ({allVideoModels.length})</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Tab Content */}
              {visibilityTab === 'chat' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>
                      已隐藏 <span className="text-amber-400 font-bold">{hiddenChatModels.length}</span> 个模型，
                      正常显示 <span className="text-emerald-400 font-bold">{Math.max(0, allChatModels.length - hiddenChatModels.length)}</span> 个模型
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('chat', [], '已恢复显示全部 AI 对话模型！')}
                        className="text-xs text-purple-400 hover:text-purple-300 hover:underline cursor-pointer"
                      >
                        全部恢复显示
                      </button>
                      <span className="text-slate-600">|</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('chat', [...allChatModels], '已隐藏全部 AI 对话模型！')}
                        className="text-xs text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                      >
                        全部设为隐藏
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pt-1 pr-1">
                    {allChatModels.length === 0 ? (
                      <div className="col-span-2 text-center text-slate-500 py-4 text-xs">暂无可配置的对话模型</div>
                    ) : (
                      allChatModels.map((m) => {
                        const isHidden = hiddenChatModels.includes(m);
                        return (
                          <div
                            key={m}
                            className={`flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                              isHidden
                                ? 'bg-slate-950/60 border-amber-500/30 text-slate-400'
                                : 'bg-slate-800/80 border-emerald-500/30 text-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1 pr-2">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-bold truncate">{m}</span>
                              </div>
                              <div className="mt-0.5">
                                {isHidden ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                                    <EyeOff className="w-2.5 h-2.5" /> 已隐藏 (用户端不显示)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                                    <Eye className="w-2.5 h-2.5" /> 正常展示 (用户端可见)
                                  </span>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={savingVisibility === 'chat'}
                              onClick={() => {
                                if (isHidden) {
                                  handleUpdateVisibility('chat', hiddenChatModels.filter((x) => x !== m), `已恢复展示对话模型 ${m}`);
                                } else {
                                  handleUpdateVisibility('chat', [...hiddenChatModels, m], `已隐藏对话模型 ${m}`);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                                isHidden
                                  ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border-emerald-500/40'
                                  : 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border-amber-500/40'
                              }`}
                            >
                              {isHidden ? '点击恢复显示' : '点击隐藏'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {visibilityTab === 'image' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>
                      已隐藏 <span className="text-amber-400 font-bold">{hiddenImageModels.length}</span> 个模型，
                      正常显示 <span className="text-emerald-400 font-bold">{Math.max(0, allImageModels.length - hiddenImageModels.length)}</span> 个模型
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('image', [], '已恢复显示全部图片模型！')}
                        className="text-xs text-purple-400 hover:text-purple-300 hover:underline cursor-pointer"
                      >
                        全部恢复显示
                      </button>
                      <span className="text-slate-600">|</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('image', [...allImageModels], '已隐藏全部图片模型！')}
                        className="text-xs text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                      >
                        全部设为隐藏
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pt-1 pr-1">
                    {allImageModels.length === 0 ? (
                      <div className="col-span-2 text-center text-slate-500 py-4 text-xs">暂无可配置的图片模型</div>
                    ) : (
                      allImageModels.map((m) => {
                        const isHidden = hiddenImageModels.includes(m);
                        return (
                          <div
                            key={m}
                            className={`flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                              isHidden
                                ? 'bg-slate-950/60 border-amber-500/30 text-slate-400'
                                : 'bg-slate-800/80 border-emerald-500/30 text-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1 pr-2">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-bold truncate">{m}</span>
                              </div>
                              <div className="mt-0.5">
                                {isHidden ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                                    <EyeOff className="w-2.5 h-2.5" /> 已隐藏 (用户端不显示)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                                    <Eye className="w-2.5 h-2.5" /> 正常展示 (用户端可见)
                                  </span>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={savingVisibility === 'image'}
                              onClick={() => {
                                if (isHidden) {
                                  handleUpdateVisibility('image', hiddenImageModels.filter((x) => x !== m), `已恢复展示图片模型 ${m}`);
                                } else {
                                  handleUpdateVisibility('image', [...hiddenImageModels, m], `已隐藏图片模型 ${m}`);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                                isHidden
                                  ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border-emerald-500/40'
                                  : 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border-amber-500/40'
                              }`}
                            >
                              {isHidden ? '点击恢复显示' : '点击隐藏'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {visibilityTab === 'video' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>
                      已隐藏 <span className="text-amber-400 font-bold">{hiddenVideoModels.length}</span> 个模型，
                      正常显示 <span className="text-emerald-400 font-bold">{Math.max(0, allVideoModels.length - hiddenVideoModels.length)}</span> 个模型
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('video', [], '已恢复显示全部视频模型！')}
                        className="text-xs text-purple-400 hover:text-purple-300 hover:underline cursor-pointer"
                      >
                        全部恢复显示
                      </button>
                      <span className="text-slate-600">|</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateVisibility('video', [...allVideoModels], '已隐藏全部视频模型！')}
                        className="text-xs text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                      >
                        全部设为隐藏
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pt-1 pr-1">
                    {allVideoModels.length === 0 ? (
                      <div className="col-span-2 text-center text-slate-500 py-4 text-xs">暂无可配置的视频模型</div>
                    ) : (
                      allVideoModels.map((m) => {
                        const isHidden = hiddenVideoModels.includes(m);
                        return (
                          <div
                            key={m}
                            className={`flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                              isHidden
                                ? 'bg-slate-950/60 border-amber-500/30 text-slate-400'
                                : 'bg-slate-850/80 border-emerald-500/30 text-white'
                            }`}
                          >
                            <div className="min-w-0 flex-1 pr-2">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-bold truncate">{m}</span>
                              </div>
                              <div className="mt-0.5">
                                {isHidden ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                                    <EyeOff className="w-2.5 h-2.5" /> 已隐藏 (用户端不显示)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                                    <Eye className="w-2.5 h-2.5" /> 正常展示 (用户端可见)
                                  </span>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={savingVisibility === 'video'}
                              onClick={() => {
                                if (isHidden) {
                                  handleUpdateVisibility('video', hiddenVideoModels.filter((x) => x !== m), `已恢复展示视频模型 ${m}`);
                                } else {
                                  handleUpdateVisibility('video', [...hiddenVideoModels, m], `已隐藏视频模型 ${m}`);
                                }
                              }}
                              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer shrink-0 disabled:opacity-50 ${
                                isHidden
                                  ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border-emerald-500/40'
                                  : 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border-amber-500/40'
                              }`}
                            >
                              {isHidden ? '点击恢复显示' : '点击隐藏'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-slate-300 font-medium">允许注册用户数量上限 (人)</label>
              <input
                type="number"
                min="0"
                value={settings.max_registered_users ?? '0'}
                onChange={(e) => setSettings({ ...settings, max_registered_users: e.target.value })}
                className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-slate-200 font-mono"
              />
              <span className="text-[11px] text-slate-500">
                设为 0 表示不限制注册人数；达到上限后自动暂停开放注册（当前已注册用户: <span className="text-purple-400 font-mono font-bold">{users.length}</span> 人）
              </span>
            </div>

            <div className="pt-2 flex items-center justify-between">
              <div>
                <div className="text-slate-300 font-medium">开放用户自由注册</div>
                <div className="text-[11px] text-slate-500">关闭后仅管理员可在后台手动添加账户</div>
              </div>
              <input
                type="checkbox"
                checked={settings.allow_registration === 'true'}
                onChange={(e) => setSettings({ ...settings, allow_registration: e.target.checked ? 'true' : 'false' })}
                className="w-4 h-4 rounded text-purple-600 bg-slate-900 border-white/20"
              />
            </div>

            {/* LINUX DO Connect OAuth 2.0 Configuration */}
            <div className="space-y-3 p-4 rounded-xl bg-blue-950/20 border border-blue-500/20">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-blue-300 font-medium flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-blue-400" />
                    LINUX DO Connect OAuth 2.0 登录
                  </div>
                  <div className="text-[11px] text-slate-400">
                    支持用户直接使用 LINUX DO 账号一键授权登录
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.linuxdo_enabled === 'true'}
                  onChange={(e) => setSettings({ ...settings, linuxdo_enabled: e.target.checked ? 'true' : 'false' })}
                  className="w-4 h-4 rounded text-blue-600 bg-slate-900 border-white/20 cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium flex items-center justify-between">
                  <span>LINUX DO 回调地址 (Redirect URI)</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(settings.linuxdo_redirect_uri || window.location.origin + '/api/auth/callback/linuxdo');
                      alert('回调地址已复制到剪贴板！');
                    }}
                    className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> 点击复制
                  </button>
                </label>
                <input
                  type="text"
                  value={settings.linuxdo_redirect_uri || window.location.origin + '/api/auth/callback/linuxdo'}
                  onChange={(e) => setSettings({ ...settings, linuxdo_redirect_uri: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-slate-200 font-mono text-[11px]"
                />
                <span className="text-[11px] text-slate-500">
                  在 LINUX DO Connect 创建 OAuth 应用时，将此地址填入应用的 Redirect URI 中
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">LINUX DO Client ID</label>
                <input
                  type="text"
                  placeholder="从 LINUX DO Connect 应用后台获取并粘贴"
                  value={settings.linuxdo_client_id || ''}
                  onChange={(e) => setSettings({ ...settings, linuxdo_client_id: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-slate-200 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">LINUX DO Client Secret</label>
                <input
                  type="password"
                  placeholder="从 LINUX DO Connect 应用后台获取并粘贴"
                  value={settings.linuxdo_client_secret || ''}
                  onChange={(e) => setSettings({ ...settings, linuxdo_client_secret: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-slate-200 font-mono text-xs"
                />
              </div>
            </div>

            <button
              onClick={handleSaveSettings}
              disabled={savingSettings}
              className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md shadow-purple-600/30 transition-all"
            >
              {savingSettings ? '正在保存...' : '保存全局设置'}
            </button>
          </div>
        </div>
      )}

      {/* ==================== TAB 6: CDK 卡密管理与分发 ==================== */}
      {activeTab === 'cdk' && (
        <div className="space-y-6">
          {/* Top Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="text-slate-400 text-xs font-medium">累计生成卡密</div>
              <div className="text-2xl font-black text-white font-mono mt-1">
                {cdkStats?.total_all || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">全站所有批次总数</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group border border-amber-500/20">
              <div className="text-amber-400 text-xs font-medium flex items-center gap-1">
                <Ticket className="w-3.5 h-3.5" />
                <span>未使用 (可供分发)</span>
              </div>
              <div className="text-2xl font-black text-amber-300 font-mono mt-1">
                {cdkStats?.total_unused || 0}
              </div>
              <div className="text-[11px] text-amber-400/70 mt-0.5">可直接导入集市分发</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group border border-emerald-500/20">
              <div className="text-emerald-400 text-xs font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>已核销兑换</span>
              </div>
              <div className="text-2xl font-black text-emerald-300 font-mono mt-1">
                {cdkStats?.total_used || 0}
              </div>
              <div className="text-[11px] text-emerald-400/70 mt-0.5">用户已充入账户</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="text-slate-400 text-xs font-medium">累计生成算力点数</div>
              <div className="text-2xl font-black text-purple-300 font-mono mt-1">
                {cdkStats?.total_quota_all || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">永久创作额度总量</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="text-slate-400 text-xs font-medium">已兑换算力点数</div>
              <div className="text-2xl font-black text-cyan-300 font-mono mt-1">
                {cdkStats?.total_quota_redeemed || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">已生效并流转给用户</div>
            </div>
          </div>

          {/* Core Operations: Generator & cdk.linux.do Export Hub */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Generation Box */}
            <div className="lg:col-span-2 glass-panel rounded-2xl p-5 border border-white/10 space-y-4">
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">批量生产 CDK 卡密</h3>
                    <p className="text-[11px] text-slate-400">为 LINUX DO 社区活动或集市批量生成具备防伪与高防碰撞的高熵兑换码</p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleGenerateCdk} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-slate-300 font-medium">批次名称 / 活动备注</label>
                  <input
                    type="text"
                    value={genBatchName}
                    onChange={(e) => setGenBatchName(e.target.value)}
                    placeholder="如: LINUX DO 社区福利第一期"
                    className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-medium">单卡点数 (永久)</label>
                  <select
                    value={genPoints}
                    onChange={(e) => setGenPoints(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-amber-300 font-mono focus:outline-none focus:border-amber-400 cursor-pointer"
                  >
                    <option value={10}>10 点 (日常签到)</option>
                    <option value={30}>30 点 (1 LDC 标配)</option>
                    <option value={50}>50 点 (活动大奖)</option>
                    <option value={100}>100 点 (豪华大包)</option>
                    <option value={120}>120 点 (进阶创作包)</option>
                    <option value={250}>250 点 (大师特惠包)</option>
                    <option value={600}>600 点 (超级锦鲤)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-300 font-medium">生成张数 (个)</label>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    value={genCount}
                    onChange={(e) => setGenCount(Number(e.target.value))}
                    className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white font-mono focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="sm:col-span-2 md:col-span-4 flex items-center justify-between pt-2 border-t border-white/5">
                  <span className="text-[11px] text-slate-400">
                    💡 每次最多可批量生成 1,000 张。生成后可直接在右侧一键复制全部未使用的卡密并前往集市创建项目。
                  </span>
                  <button
                    type="submit"
                    disabled={generatingCdk}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-bold shadow-md shadow-amber-500/20 text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {generatingCdk ? (
                      <span>正在批量生成...</span>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>立即批量生成 {genCount} 张卡密</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* Right 1 Col: cdk.linux.do Export Hub */}
            <div className="glass-panel rounded-2xl p-5 border border-amber-500/30 bg-gradient-to-b from-amber-950/10 to-transparent space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-orange-500/20 border border-orange-500/30 flex items-center justify-center text-orange-400">
                      <ExternalLink className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">cdk.linux.do 对接枢纽</h4>
                      <p className="text-[10px] text-amber-300/80">LINUX DO 官方兑换码分发与交易平台</p>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  在集市新建项目时需要粘贴卡密（每行一个）。点击下方按钮可一键获取当前未使用的全部卡密：
                </p>

                {copiedBatchMsg && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs leading-snug animate-pulse">
                    ✅ {copiedBatchMsg}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-white/5">
                <button
                  type="button"
                  onClick={handleCopyAllUnused}
                  disabled={exportingRaw}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold shadow-lg shadow-amber-500/20 text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>一键复制所有未使用的卡密 (每行一个)</span>
                </button>

                <a
                  href="https://cdk.linux.do/"
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>打开 cdk.linux.do 平台新建分发</span>
                  <ExternalLink className="w-3 h-3 text-slate-400" />
                </a>
              </div>
            </div>
          </div>

          {/* Filter Bar & Data Table */}
          <div className="glass-panel rounded-2xl p-5 border border-white/10 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">CDK 卡密明细清单</h3>
                <span className="text-xs text-slate-400">共 {cdkTotal} 条记录</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {/* Batch Filter */}
                <select
                  value={cdkFilterBatch}
                  onChange={(e) => {
                    setCdkFilterBatch(e.target.value);
                    setCdkPage(1);
                  }}
                  className="bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-slate-300 focus:outline-none focus:border-amber-400 cursor-pointer"
                >
                  <option value="">全部批次</option>
                  {cdkBatches.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>

                {/* Status Filter */}
                <select
                  value={cdkFilterStatus}
                  onChange={(e) => {
                    setCdkFilterStatus(e.target.value);
                    setCdkPage(1);
                  }}
                  className="bg-slate-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-slate-300 focus:outline-none focus:border-amber-400 cursor-pointer"
                >
                  <option value="">全部状态</option>
                  <option value="unused">未使用</option>
                  <option value="used">已兑换</option>
                </select>

                {/* Search */}
                <div className="relative">
                  <input
                    type="text"
                    value={cdkFilterSearch}
                    onChange={(e) => {
                      setCdkFilterSearch(e.target.value);
                      setCdkPage(1);
                    }}
                    placeholder="按卡密搜索..."
                    className="bg-slate-900 border border-white/10 rounded-xl pl-2.5 pr-7 py-1.5 text-white placeholder-slate-500 font-mono text-xs focus:outline-none focus:border-amber-400"
                  />
                  {cdkFilterSearch && (
                    <button
                      onClick={() => setCdkFilterSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Refresh */}
                <button
                  onClick={() => loadCdk(cdkPage)}
                  disabled={loadingCdk}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
                  title="刷新列表"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingCdk ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto rounded-xl border border-white/5">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-900/90 text-slate-400 border-b border-white/5">
                    <th className="p-3 font-semibold">ID</th>
                    <th className="p-3 font-semibold">卡密兑换码 (点击复制)</th>
                    <th className="p-3 font-semibold">包含算力</th>
                    <th className="p-3 font-semibold">批次备注</th>
                    <th className="p-3 font-semibold">状态</th>
                    <th className="p-3 font-semibold">生成时间</th>
                    <th className="p-3 font-semibold">核销时间 / 兑换用户</th>
                    <th className="p-3 font-semibold text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {cdkItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-500">
                        {loadingCdk ? '正在加载卡密数据...' : '暂无符合条件的 CDK 卡密记录，请先在上方批量生成'}
                      </td>
                    </tr>
                  ) : (
                    cdkItems.map((item) => {
                      const isUnused = item.status === 'unused';
                      const isCopied = copiedCdkId === item.id;
                      return (
                        <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="p-3 text-slate-500 font-mono">{item.id}</td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => handleCopySingleCode(item.id, item.code)}
                              className="font-mono text-slate-200 hover:text-amber-300 flex items-center gap-1.5 group cursor-pointer"
                              title="点击复制该卡密"
                            >
                              <span className="font-semibold">{item.code}</span>
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3 text-slate-500 group-hover:text-amber-400 transition-colors" />
                              )}
                            </button>
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-md bg-amber-400/10 text-amber-300 border border-amber-400/20 font-mono font-bold">
                              +{item.quota_points} 点
                            </span>
                          </td>
                          <td className="p-3 text-slate-300 max-w-[150px] truncate">
                            {item.batch_name || '-'}
                          </td>
                          <td className="p-3">
                            {isUnused ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-400/15 text-amber-300 border border-amber-400/30">
                                未使用
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                已核销
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-slate-400 font-mono text-[11px]">
                            {item.created_at || '-'}
                          </td>
                          <td className="p-3 text-slate-300 text-[11px]">
                            {item.status === 'used' ? (
                              <div>
                                <div className="text-emerald-400 font-mono">{item.used_at}</div>
                                <div className="text-slate-400 text-[10px] flex items-center gap-1">
                                  <span>用户:</span>
                                  <span className="text-white font-medium">
                                    {item.used_by_linuxdo_username || item.used_by_username || `ID:${item.used_by_user_id}`}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-500">-</span>
                            )}
                          </td>
                          <td className="p-3 text-right">
                            {isUnused ? (
                              <button
                                onClick={() => handleDeleteCdk(item.id)}
                                className="p-1 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                                title="删除该卡密"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-slate-600 text-[11px]">不可删</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {cdkTotal > cdkPageSize && (
              <div className="flex items-center justify-between text-xs text-slate-400 pt-2">
                <span>
                  第 {cdkPage} 页 / 共 {Math.ceil(cdkTotal / cdkPageSize)} 页
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={cdkPage <= 1 || loadingCdk}
                    onClick={() => {
                      const p = cdkPage - 1;
                      setCdkPage(p);
                      loadCdk(p);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    上一页
                  </button>
                  <button
                    disabled={cdkPage >= Math.ceil(cdkTotal / cdkPageSize) || loadingCdk}
                    onClick={() => {
                      const p = cdkPage + 1;
                      setCdkPage(p);
                      loadCdk(p);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 7: 注册邀请码管理与论坛分发 ==================== */}
      {activeTab === 'invitation' && (
        <div className="space-y-6">
          {/* Top Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="text-slate-400 text-xs font-medium">累计生成邀请码</div>
              <div className="text-2xl font-black text-white font-mono mt-1">
                {invStats?.total_all || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">全站所有批次总量</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group border border-indigo-500/30 bg-indigo-950/20">
              <div className="text-indigo-400 text-xs font-medium flex items-center gap-1">
                <Key className="w-3.5 h-3.5" />
                <span>有效待用邀请码</span>
              </div>
              <div className="text-2xl font-black text-indigo-300 font-mono mt-1">
                {invStats?.total_active || 0}
              </div>
              <div className="text-[11px] text-indigo-400/70 mt-0.5">可直接发帖分发供注册</div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group border border-emerald-500/20">
              <div className="text-emerald-400 text-xs font-medium flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5" />
                <span>已注册消耗人次</span>
              </div>
              <div className="text-2xl font-black text-emerald-300 font-mono mt-1">
                {invStats?.total_used_count || 0}
              </div>
              <div className="text-[11px] text-emerald-400/70 mt-0.5">
                已成功邀请注册的用户数
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 relative overflow-hidden group">
              <div className="text-slate-400 text-xs font-medium">包含分发批次</div>
              <div className="text-2xl font-black text-purple-300 font-mono mt-1">
                {invBatches.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">论坛与渠道备注分组</div>
            </div>
          </div>

          {/* Operations: Generator & Forum Distribution Hub */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Generation Box */}
            <div className="lg:col-span-2 glass-panel rounded-2xl p-5 border border-white/10 space-y-4">
              <div className="flex items-center justify-between border-b border-white/5 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">批量生成注册邀请码</h3>
                    <p className="text-xs text-slate-400">生成高强度独立邀请码，分发至各大论坛开启专属邀请制</p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleGenerateInvitations} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-slate-300 font-medium">批次名称 / 分发论坛备注</label>
                    <input
                      type="text"
                      placeholder="如: V2EX论坛首发 / NodeSeek / TG专属"
                      value={genInvBatchName}
                      onChange={(e) => setGenInvBatchName(e.target.value)}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                    <span className="text-[11px] text-slate-500">用于区分论坛来源与分发进度</span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-300 font-medium">单码最大可用次数</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={genInvMaxUses}
                      onChange={(e) => setGenInvMaxUses(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white font-mono focus:outline-none focus:border-indigo-500"
                      required
                    />
                    <span className="text-[11px] text-slate-500">默认 1 次（一码一人），也可设为多人共享码</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-slate-300 font-medium">生成数量 (个)</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={genInvCount}
                      onChange={(e) => setGenInvCount(Number(e.target.value))}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white font-mono focus:outline-none focus:border-indigo-500"
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-300 font-medium">会员时长</label>
                      <span className="text-[11px] text-indigo-400 font-bold">{genInvDurationDays} 天会员</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 3, 7, 15, 30].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setGenInvDurationDays(d)}
                          className={`px-2 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            genInvDurationDays === d
                              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                              : 'bg-slate-900 text-slate-400 border border-white/10 hover:text-white'
                          }`}
                        >
                          {d}天{d === 1 ? '(24h)' : ''}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={genInvDurationDays}
                        onChange={(e) => setGenInvDurationDays(Math.max(1, Number(e.target.value)))}
                        className="w-14 bg-slate-900 border border-white/10 rounded-lg px-1.5 py-1.5 text-white text-xs font-mono focus:outline-none focus:border-indigo-500 text-center"
                        title="自定义天数"
                      />
                    </div>
                    <span className="text-[11px] text-slate-500">用于注册或兑换获相应天数无限制特权</span>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-300 font-medium">邀请码前缀</label>
                    <input
                      type="text"
                      maxLength={10}
                      value={genInvPrefix}
                      onChange={(e) => setGenInvPrefix(e.target.value.toUpperCase())}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white font-mono focus:outline-none focus:border-indigo-500"
                    />
                    <span className="text-[11px] text-slate-500">如 SBG / INV / VIP</span>
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="submit"
                    disabled={generatingInv}
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-brand-600 hover:from-indigo-500 hover:to-brand-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/30 flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {generatingInv ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>正在快速生成...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        <span>立即批量生成 {genInvCount} 个【{genInvDurationDays}天VIP】邀请码</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* Right 1 Col: Forum Distribution Hub */}
            <div className="glass-panel rounded-2xl p-5 border border-white/10 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center gap-2 border-b border-white/5 pb-3">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                    <ExternalLink className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">论坛发帖一键分发</h3>
                    <p className="text-xs text-slate-400">一键导出未使用的有效邀请码</p>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  系统已开启严格<strong>邀请注册制度</strong>并关闭自由注册通道。您可以直接点击下方按钮一键复制当前批次或全部未使用的邀请码（纯文本换行格式，每行一个），直接粘贴至各大论坛帖子发布！
                </p>

                {invFilterBatch && (
                  <div className="text-xs text-indigo-300 bg-indigo-950/40 p-2.5 rounded-xl border border-indigo-500/30">
                    当前选定导出批次: <strong>{invFilterBatch}</strong>
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-white/5">
                {copiedInvBatchMsg && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-in fade-in">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span>{copiedInvBatchMsg}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleCopyAllUnusedInvitations}
                  disabled={exportingInvRaw || (invStats?.total_active || 0) === 0}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-40"
                >
                  {exportingInvRaw ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>一键复制全部有效邀请码 (每行一个)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Table of Invitation Codes */}
          <div className="glass-panel rounded-2xl p-5 border border-white/10 space-y-4">
            {/* Filter Bar */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-b border-white/5 pb-4">
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto text-xs">
                {/* Batch Filter */}
                <select
                  value={invFilterBatch}
                  onChange={(e) => setInvFilterBatch(e.target.value)}
                  className="bg-slate-900 border border-white/10 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">全部批次 ({invBatches.length})</option>
                  {invBatches.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>

                {/* Status Filter */}
                <select
                  value={invFilterStatus}
                  onChange={(e) => setInvFilterStatus(e.target.value)}
                  className="bg-slate-900 border border-white/10 rounded-xl px-3 py-1.5 text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">全部状态</option>
                  <option value="active">有效待注册 (active)</option>
                  <option value="used">已用完 (used)</option>
                </select>

                {/* Search */}
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    placeholder="按邀请码搜索..."
                    value={invFilterSearch}
                    onChange={(e) => setInvFilterSearch(e.target.value)}
                    className="w-full sm:w-48 bg-slate-900 border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  {invFilterSearch && (
                    <button
                      onClick={() => setInvFilterSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <button
                onClick={() => loadInvitations(invPage)}
                disabled={loadingInv}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-white/5 transition-colors cursor-pointer"
                title="刷新邀请码列表"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingInv ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 bg-slate-900/60 uppercase text-[10px] tracking-wider border-b border-white/5">
                  <tr>
                    <th className="p-3">ID</th>
                    <th className="p-3">邀请码</th>
                    <th className="p-3">分发批次</th>
                    <th className="p-3">使用进度</th>
                    <th className="p-3">状态</th>
                    <th className="p-3">会员时长</th>
                    <th className="p-3">创建时间</th>
                    <th className="p-3">最近使用者</th>
                    <th className="p-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono">
                  {invItems.length > 0 ? (
                    invItems.map((item) => {
                      const isUnused = item.status === 'active' && item.used_count < item.max_uses;
                      return (
                        <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="p-3 text-slate-500 font-normal">{item.id}</td>
                          <td className="p-3 font-bold text-white flex items-center gap-2">
                            <span className="tracking-wide text-indigo-300">{item.code}</span>
                            <button
                              type="button"
                              onClick={() => handleCopySingleInvitation(item.id, item.code)}
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
                              title="复制邀请码"
                            >
                              {copiedInvId === item.id ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </td>
                          <td className="p-3 font-sans text-slate-300 text-[11px]">
                            {item.batch_name || '-'}
                          </td>
                          <td className="p-3 text-slate-300">
                            <span className="font-bold text-indigo-300">{item.used_count}</span>
                            <span className="text-slate-500"> / {item.max_uses}</span>
                          </td>
                          <td className="p-3 font-sans">
                            {isUnused ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                有效待注册
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-500 border border-white/5">
                                已使用完毕
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-sans">
                              {item.duration_days || 1} 天会员
                            </span>
                          </td>
                          <td className="p-3 text-slate-400 text-[11px]">
                            {item.created_at ? formatAuditTime(item.created_at) : '-'}
                          </td>
                          <td className="p-3 font-sans text-slate-300 text-[11px]">
                            {item.used_by_username ? (
                              <span className="text-brand-300 font-semibold">{item.used_by_username}</span>
                            ) : (
                              <span className="text-slate-600">-</span>
                            )}
                          </td>
                          <td className="p-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteInvitation(item.id)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                              title="删除此邀请码"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-slate-500 font-sans text-xs">
                        {loadingInv ? '正在加载邀请码列表...' : '未找到匹配的邀请码记录，请在上方批量生成'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {invTotal > invPageSize && (
              <div className="flex items-center justify-between pt-3 border-t border-white/5 text-xs">
                <span className="text-slate-400">
                  共 {invTotal} 条记录 · 第 {invPage} 页 / 共 {Math.ceil(invTotal / invPageSize)} 页
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => loadInvitations(invPage - 1)}
                    disabled={invPage <= 1 || loadingInv}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    上一页
                  </button>
                  <button
                    onClick={() => loadInvitations(invPage + 1)}
                    disabled={invPage >= Math.ceil(invTotal / invPageSize) || loadingInv}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 8: 用户私信与全员公告 ==================== */}
      {activeTab === 'messages' && (
        <AdminMessagesPanel />
      )}

      {/* Add Provider Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-white">添加 OpenAI 兼容上游供应商</h3>

            <form onSubmit={handleCreateProvider} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300">供应商名称</label>
                <input
                  type="text"
                  placeholder="如: Grok 官方网关 / 个人中转站"
                  value={newProvider.name}
                  onChange={(e) => setNewProvider({ ...newProvider, name: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300">API 基础地址 (Base URL)</label>
                <input
                  type="text"
                  placeholder="https://api.openai.com/v1"
                  value={newProvider.base_url}
                  onChange={(e) => setNewProvider({ ...newProvider, base_url: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300">API 密钥 (API Key / Token)</label>
                <input
                  type="password"
                  placeholder="Bearer g2a_... 或 sk-..."
                  value={newProvider.api_key}
                  onChange={(e) => setNewProvider({ ...newProvider, api_key: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300">支持的模型 (逗号分隔)</label>
                <input
                  type="text"
                  placeholder="gpt-image-2, grok-imagine-image-2.0, grok-imagine-video"
                  value={newProvider.models_str}
                  onChange={(e) => setNewProvider({ ...newProvider, models_str: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-300">优先级 (越小越高)</label>
                  <input
                    type="number"
                    value={newProvider.priority}
                    onChange={(e) => setNewProvider({ ...newProvider, priority: Number(e.target.value) })}
                    className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white"
                  />
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    type="checkbox"
                    id="isActiveCheck"
                    checked={newProvider.is_active}
                    onChange={(e) => setNewProvider({ ...newProvider, is_active: e.target.checked })}
                    className="w-4 h-4 rounded text-purple-600 bg-slate-900"
                  />
                  <label htmlFor="isActiveCheck" className="text-slate-300 cursor-pointer">立即启用</label>
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    type="checkbox"
                    id="isAdminOnlyCheck"
                    checked={newProvider.is_admin_only}
                    onChange={(e) => setNewProvider({ ...newProvider, is_admin_only: e.target.checked })}
                    className="w-4 h-4 rounded text-amber-500 bg-slate-900"
                  />
                  <label htmlFor="isAdminOnlyCheck" className="text-amber-300 cursor-pointer flex items-center gap-1 font-medium">
                    🔒 仅管理员可见
                  </label>
                </div>
              </div>

              <div className="flex gap-2 pt-3 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold shadow-md shadow-purple-600/30"
                >
                  确认添加
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Provider Modal */}
      {editingProvider && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 relative border border-white/10">
            <button
              onClick={() => setEditingProvider(null)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 border-b border-white/5 pb-3">
              <div className="w-8 h-8 rounded-lg bg-purple-600/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
                <Edit3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">修改上游供应商配置</h3>
                <p className="text-xs text-slate-400">更新供应商名称、接口地址、密钥或绑定的生成模型</p>
              </div>
            </div>

            <form onSubmit={handleSaveEditProvider} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="text-slate-300 font-medium">供应商名称</label>
                <input
                  type="text"
                  value={editProviderForm.name}
                  onChange={(e) => setEditProviderForm({ ...editProviderForm, name: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-medium"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300 font-medium">接口地址 (Base URL)</label>
                <input
                  type="text"
                  value={editProviderForm.base_url}
                  onChange={(e) => setEditProviderForm({ ...editProviderForm, base_url: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-slate-300 font-medium flex items-center justify-between">
                  <span>API 密钥 (API Key / Token)</span>
                  <span className="text-[10px] text-slate-500 font-normal">留空保持原密钥不变</span>
                </label>
                <input
                  type="password"
                  placeholder="留空则保持原密钥不变，输入新密钥则覆盖..."
                  value={editProviderForm.api_key}
                  onChange={(e) => setEditProviderForm({ ...editProviderForm, api_key: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono placeholder:text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-slate-300 font-medium">支持的模型 (逗号分隔)</label>
                  <button
                    type="button"
                    onClick={handleFetchAndFillInEdit}
                    disabled={fetchingInEdit}
                    className="text-[11px] text-purple-400 hover:text-purple-300 flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <Sparkles className={`w-3 h-3 ${fetchingInEdit ? 'animate-spin' : ''}`} />
                    <span>{fetchingInEdit ? '正在从上游拉取...' : '从上游接口拉取填入'}</span>
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="gpt-image-2, gpt-image-2.5-flare, grok-imagine-video"
                  value={editProviderForm.models_str}
                  onChange={(e) => setEditProviderForm({ ...editProviderForm, models_str: e.target.value })}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  required
                />
                <span className="text-[10px] text-slate-500">示例: gpt-image-2, gpt-image-2.5-flare, grok-imagine-video</span>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="space-y-1">
                  <label className="text-slate-300 font-medium">优先级 (越小越高)</label>
                  <input
                    type="number"
                    value={editProviderForm.priority}
                    onChange={(e) => setEditProviderForm({ ...editProviderForm, priority: Number(e.target.value) })}
                    className="w-full bg-slate-900 border border-white/10 rounded-xl p-2 text-white font-mono"
                  />
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    type="checkbox"
                    id="editIsActiveCheck"
                    checked={editProviderForm.is_active}
                    onChange={(e) => setEditProviderForm({ ...editProviderForm, is_active: e.target.checked })}
                    className="w-4 h-4 rounded text-purple-600 bg-slate-900 cursor-pointer"
                  />
                  <label htmlFor="editIsActiveCheck" className="text-slate-300 cursor-pointer select-none">立即启用</label>
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <input
                    type="checkbox"
                    id="editIsAdminOnlyCheck"
                    checked={editProviderForm.is_admin_only}
                    onChange={(e) => setEditProviderForm({ ...editProviderForm, is_admin_only: e.target.checked })}
                    className="w-4 h-4 rounded text-amber-500 bg-slate-900 cursor-pointer"
                  />
                  <label htmlFor="editIsAdminOnlyCheck" className="text-amber-300 cursor-pointer select-none font-medium">
                    🔒 仅管理员
                  </label>
                </div>
              </div>

              <div className="flex gap-2 pt-3 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setEditingProvider(null)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingEditProvider}
                  className="flex-1 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50"
                >
                  {savingEditProvider ? '正在保存...' : '确认修改'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 relative border border-white/10">
            <button
              onClick={() => setResetUser(null)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Key className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">重置用户密码 (管理员)</h3>
                <p className="text-xs text-slate-400">
                  为用户 <span className="text-amber-400 font-bold font-mono">{resetUser.username}</span> 设定新登录密码
                </p>
              </div>
            </div>

            {resetError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center gap-2 text-xs text-red-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}

            {resetSuccess && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2 text-xs text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{resetSuccess}</span>
              </div>
            )}

            <form onSubmit={handleAdminResetPassword} className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="text-slate-300 font-medium">输入新密码 (至少 6 位)</label>
                <input
                  type="password"
                  placeholder="请输入该用户的新密码..."
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  className="w-full bg-slate-900 border border-white/10 rounded-xl p-2.5 text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500 font-mono"
                  required
                />
              </div>

              <div className="flex gap-2 pt-2 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setResetUser(null)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={resetLoading}
                  className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shadow-md shadow-amber-600/30 transition-all disabled:opacity-50"
                >
                  {resetLoading ? '正在重置...' : '确认重置密码'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: FETCH & SYNC UPSTREAM MODELS ==================== */}
      {fetchModelsProvider && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 relative border border-white/10 max-h-[90vh] flex flex-col">
            <button
              onClick={() => setFetchModelsProvider(null)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2.5 border-b border-white/5 pb-3">
              <div className="w-8 h-8 rounded-lg bg-purple-600/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <span>从上游 API 拉取真实模型</span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-purple-300 font-mono">
                    {fetchModelsProvider.name}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 font-mono">{fetchModelsProvider.base_url}/models</p>
              </div>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto space-y-4 pr-1 text-xs">
              {fetchingModelsId === fetchModelsProvider.id ? (
                <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400">
                  <RefreshCw className="w-8 h-8 animate-spin text-purple-400" />
                  <p className="text-sm">正在请求上游接口 `/models` 并检测模型中...</p>
                  <p className="text-[11px] text-slate-500">（通常需要 2~10 秒，请稍候）</p>
                </div>
              ) : fetchedData ? (
                <>
                  {fetchedData.status === 'success' ? (
                    <>
                      {/* Summary Banner */}
                      <div className="bg-purple-500/10 border border-purple-500/20 rounded-xl p-3 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-purple-200 font-medium">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                          <span>{fetchedData.message}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleFetchModels(fetchModelsProvider.id)}
                          className="flex items-center gap-1 text-[11px] text-purple-300 hover:text-white px-2.5 py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>重新拉取</span>
                        </button>
                      </div>

                      {syncSuccessMsg && (
                        <div className="bg-emerald-500/15 border border-emerald-500/30 rounded-xl p-3 flex items-center gap-2 text-emerald-300 font-medium animate-fadeIn">
                          <Check className="w-4 h-4 flex-shrink-0" />
                          <span>{syncSuccessMsg}</span>
                        </div>
                      )}

                      {/* Image Models Section */}
                      <div className="glass-card rounded-xl p-4 space-y-3 border border-purple-500/20">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <ImageIcon className="w-4 h-4 text-purple-400" />
                            <span className="font-bold text-white text-xs">检测到的真实生图模型 ({fetchedData.image_models.length})</span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                const set = new Set(selectedSyncModels);
                                fetchedData.image_models.forEach(m => set.add(m));
                                setSelectedSyncModels(Array.from(set));
                              }}
                              className="text-purple-400 hover:text-purple-300 hover:underline cursor-pointer"
                            >
                              全选
                            </button>
                            <span className="text-slate-600">|</span>
                            <button
                              type="button"
                              onClick={() => {
                                const imgSet = new Set(fetchedData.image_models);
                                setSelectedSyncModels(selectedSyncModels.filter(m => !imgSet.has(m)));
                              }}
                              className="text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                            >
                              清空
                            </button>
                          </div>
                        </div>

                        {fetchedData.image_models.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {fetchedData.image_models.map((m) => {
                              const isChecked = selectedSyncModels.includes(m);
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => {
                                    if (isChecked) {
                                      setSelectedSyncModels(selectedSyncModels.filter(x => x !== m));
                                    } else {
                                      setSelectedSyncModels([...selectedSyncModels, m]);
                                    }
                                  }}
                                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-all cursor-pointer ${
                                    isChecked
                                      ? 'bg-purple-600/30 border-purple-500 text-purple-200 shadow-sm shadow-purple-500/20'
                                      : 'bg-slate-900/60 border-white/10 text-slate-400 hover:border-white/20'
                                  }`}
                                >
                                  <div className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                                    isChecked ? 'bg-purple-600 border-purple-400 text-white' : 'border-slate-600'
                                  }`}>
                                    {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </div>
                                  <span>{m}</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-slate-500 text-[11px] py-2">上游未识别到含 image/imagen/flux 等关键词的生图模型</div>
                        )}
                      </div>

                      {/* Video Models Section */}
                      <div className="glass-card rounded-xl p-4 space-y-3 border border-indigo-500/20">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <VideoIcon className="w-4 h-4 text-indigo-400" />
                            <span className="font-bold text-white text-xs">检测到的真实视频模型 ({fetchedData.video_models.length})</span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                const set = new Set(selectedSyncModels);
                                fetchedData.video_models.forEach(m => set.add(m));
                                setSelectedSyncModels(Array.from(set));
                              }}
                              className="text-indigo-400 hover:text-indigo-300 hover:underline cursor-pointer"
                            >
                              全选
                            </button>
                            <span className="text-slate-600">|</span>
                            <button
                              type="button"
                              onClick={() => {
                                const vidSet = new Set(fetchedData.video_models);
                                setSelectedSyncModels(selectedSyncModels.filter(m => !vidSet.has(m)));
                              }}
                              className="text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                            >
                              清空
                            </button>
                          </div>
                        </div>

                        {fetchedData.video_models.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {fetchedData.video_models.map((m) => {
                              const isChecked = selectedSyncModels.includes(m);
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => {
                                    if (isChecked) {
                                      setSelectedSyncModels(selectedSyncModels.filter(x => x !== m));
                                    } else {
                                      setSelectedSyncModels([...selectedSyncModels, m]);
                                    }
                                  }}
                                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-all cursor-pointer ${
                                    isChecked
                                      ? 'bg-indigo-600/30 border-indigo-500 text-indigo-200 shadow-sm shadow-indigo-500/20'
                                      : 'bg-slate-900/60 border-white/10 text-slate-400 hover:border-white/20'
                                  }`}
                                >
                                  <div className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                                    isChecked ? 'bg-indigo-600 border-indigo-400 text-white' : 'border-slate-600'
                                  }`}>
                                    {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </div>
                                  <span>{m}</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-slate-500 text-[11px] py-2">上游未识别到含 video/veo/sora 等关键词的视频模型</div>
                        )}
                      </div>

                      {/* Other Models Section (Chat / Text Models) */}
                      {fetchedData.other_models.length > 0 && (
                        <div className="glass-card rounded-xl p-3 space-y-2 border border-purple-500/20">
                          <div className="flex items-center justify-between">
                            <button
                              type="button"
                              onClick={() => setShowOtherModels(!showOtherModels)}
                              className="flex items-center gap-1.5 text-slate-300 hover:text-white text-xs font-bold py-1 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5 text-purple-400" />
                              <span>检测到的真实对话/文本模型 ({fetchedData.other_models.length} 个，同步后生效于 AI 对话)</span>
                              <span className="text-[11px] text-purple-400 flex items-center gap-1 ml-1">
                                {showOtherModels ? '收起' : '展开'}
                                {showOtherModels ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowOtherModels(true);
                                  const set = new Set(selectedSyncModels);
                                  fetchedData.other_models.forEach(m => set.add(m));
                                  setSelectedSyncModels(Array.from(set));
                                }}
                                className="text-purple-400 hover:text-purple-300 hover:underline cursor-pointer"
                              >
                                全选
                              </button>
                              <span className="text-slate-600">|</span>
                              <button
                                type="button"
                                onClick={() => {
                                  const otherSet = new Set(fetchedData.other_models);
                                  setSelectedSyncModels(selectedSyncModels.filter(m => !otherSet.has(m)));
                                }}
                                className="text-slate-400 hover:text-slate-300 hover:underline cursor-pointer"
                              >
                                清空
                              </button>
                            </div>
                          </div>

                          {showOtherModels && (
                            <div className="pt-2 border-t border-white/5 flex flex-wrap gap-1.5 max-h-44 overflow-y-auto">
                              {fetchedData.other_models.map((m) => {
                                const isChecked = selectedSyncModels.includes(m);
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => {
                                      if (isChecked) {
                                        setSelectedSyncModels(selectedSyncModels.filter(x => x !== m));
                                      } else {
                                        setSelectedSyncModels([...selectedSyncModels, m]);
                                      }
                                    }}
                                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-all cursor-pointer flex items-center gap-1.5 ${
                                      isChecked
                                        ? 'bg-purple-600/30 border-purple-400 text-purple-200 shadow-sm shadow-purple-500/20'
                                        : 'bg-slate-900/60 border-white/10 text-slate-400 hover:border-white/20'
                                    }`}
                                  >
                                    <div className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                                      isChecked ? 'bg-purple-600 border-purple-400 text-white' : 'border-slate-600'
                                    }`}>
                                      {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                    </div>
                                    <span>{m}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 text-center space-y-2">
                      <AlertCircle className="w-8 h-8 text-red-400 mx-auto" />
                      <p className="text-sm text-red-300 font-medium">{fetchedData.message}</p>
                      <button
                        type="button"
                        onClick={() => handleFetchModels(fetchModelsProvider.id)}
                        className="px-3 py-1.5 rounded-lg bg-red-600/30 hover:bg-red-600/50 text-red-200 text-xs font-medium transition-colors cursor-pointer"
                      >
                        重试拉取
                      </button>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {/* Footer Buttons */}
            <div className="pt-3 border-t border-white/5 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                已选中 <span className="font-bold text-white font-mono">{selectedSyncModels.length}</span> 个模型
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFetchModelsProvider(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                >
                  关闭
                </button>
                <button
                  type="button"
                  onClick={handleSyncModels}
                  disabled={syncingModels || selectedSyncModels.length === 0}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-purple-600/30 transition-all cursor-pointer"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${syncingModels ? 'animate-spin' : ''}`} />
                  <span>{syncingModels ? '正在同步至工坊与AI对话...' : '一键同步选中模型到工坊与AI对话'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIP Management Modal */}
      {vipManageUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg bg-[#0f1422] border border-indigo-500/30 rounded-2xl shadow-2xl overflow-hidden p-6 space-y-5 text-left">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/30">
                  <Crown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <span>会员权限管理</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-mono">
                      UID: {vipManageUser.id}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400">
                    为用户 <strong className="text-white font-mono">{vipManageUser.username}</strong> 调整会员有效期
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVipManageUser(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Current VIP Status Card */}
            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-white/5 space-y-1.5 text-xs">
              <div className="text-slate-400 font-medium">当前会员状态：</div>
              <div className="flex items-center gap-2">
                {vipManageUser.role === 'admin' ? (
                  <span className="px-2.5 py-1 rounded-lg font-bold text-xs bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    👑 超级管理员 (永久全功能无限使用)
                  </span>
                ) : vipManageUser.is_vip ? (
                  <div className="space-y-1">
                    <span className="px-2.5 py-1 rounded-lg font-bold text-xs bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 inline-block">
                      ⚡ VIP 有效 · {vipManageUser.vip_remaining_label || '-'}
                    </span>
                    <div className="text-[11px] text-slate-400 font-mono">
                      到期时间 (北京时间): {vipManageUser.vip_expires_at || '-'}
                    </div>
                  </div>
                ) : (
                  <div>
                    <span className="px-2.5 py-1 rounded-lg font-bold text-xs bg-rose-500/20 text-rose-300 border border-rose-500/30 inline-block">
                      ⚠️ 会员已到期 / 未开通
                    </span>
                    {vipManageUser.vip_expires_at && (
                      <div className="text-[11px] text-slate-500 font-mono mt-1">
                        上次到期: {vipManageUser.vip_expires_at}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Arbitrary Duration Setting */}
            <div className="p-3.5 rounded-xl bg-indigo-950/30 border border-indigo-500/20 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-indigo-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  <span>设置任意会员时长</span>
                </label>
                <span className="text-[11px] text-slate-400">支持输入任意天数或小时</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.1"
                  step="any"
                  value={arbitraryDurationVal}
                  onChange={(e) => setArbitraryDurationVal(parseFloat(e.target.value) || 0)}
                  placeholder="时长数值"
                  className="w-28 bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                />
                <select
                  value={arbitraryDurationUnit}
                  onChange={(e) => setArbitraryDurationUnit(e.target.value as 'days' | 'hours')}
                  className="bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-slate-200 text-xs font-medium focus:outline-none focus:border-indigo-500"
                >
                  <option value="days">天 (Days)</option>
                  <option value="hours">小时 (Hours)</option>
                </select>
                <div className="flex-1 flex gap-1.5 justify-end">
                  <button
                    type="button"
                    disabled={updatingVip || arbitraryDurationVal <= 0}
                    onClick={() => {
                      if (arbitraryDurationUnit === 'days') {
                        handleUpdateUserVip(vipManageUser.id, { add_days: arbitraryDurationVal });
                      } else {
                        handleUpdateUserVip(vipManageUser.id, { add_hours: arbitraryDurationVal });
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold transition-all shadow-md shadow-indigo-600/30 cursor-pointer"
                    title="在现有剩余到期时间上继续延长（若已到期则从当前时间算起）"
                  >
                    + 累加延期
                  </button>
                  <button
                    type="button"
                    disabled={updatingVip || arbitraryDurationVal <= 0}
                    onClick={() => {
                      if (arbitraryDurationUnit === 'days') {
                        handleUpdateUserVip(vipManageUser.id, { set_days: arbitraryDurationVal });
                      } else {
                        handleUpdateUserVip(vipManageUser.id, { set_hours: arbitraryDurationVal });
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white text-xs font-bold transition-all shadow-md shadow-purple-600/30 cursor-pointer"
                    title="从当前时刻开始重新设定有效时长（覆盖原有到期时间）"
                  >
                    ⚡ 从现在重设
                  </button>
                </div>
              </div>
            </div>

            {/* Quick Duration Extension */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300">常用预设时长（快速累加）：</label>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { days: 1, label: '+1 天 (24h)' },
                  { days: 3, label: '+3 天 (72h)' },
                  { days: 7, label: '+7 天 (周卡)' },
                  { days: 15, label: '+15 天 (半月)' },
                  { days: 30, label: '+30 天 (月卡)' },
                  { days: 90, label: '+90 天 (季卡)' },
                  { days: 180, label: '+180 天 (半年)' },
                  { days: 365, label: '+365 天 (年卡)' },
                ].map((item) => (
                  <button
                    key={item.days}
                    type="button"
                    disabled={updatingVip}
                    onClick={() => handleUpdateUserVip(vipManageUser.id, { add_days: item.days })}
                    className="p-2 rounded-xl bg-slate-800/80 hover:bg-indigo-600/30 border border-white/5 hover:border-indigo-500/50 text-slate-200 hover:text-white text-xs font-semibold transition-all cursor-pointer text-center disabled:opacity-50"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Special Actions: Permanent VIP & Revoke/Clear VIP */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={updatingVip}
                onClick={() => {
                  if (confirm(`确认将用户 ${vipManageUser.username} 设置为永久 VIP 会员吗？`)) {
                    handleUpdateUserVip(vipManageUser.id, { is_permanent: true });
                  }
                }}
                className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-600/30 to-purple-600/30 hover:from-amber-600/50 hover:to-purple-600/50 border border-amber-500/30 text-amber-200 text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Crown className="w-4 h-4 text-amber-400" />
                <span>设为永久 VIP 会员</span>
              </button>
              <button
                type="button"
                disabled={updatingVip}
                onClick={() => {
                  if (confirm(`确认立即清除用户 ${vipManageUser.username} 的会员资格吗？（设为已到期）`)) {
                    handleUpdateUserVip(vipManageUser.id, { clear_vip: true });
                  }
                }}
                className="py-2.5 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/30 text-rose-300 text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <X className="w-4 h-4 text-rose-400" />
                <span>清除会员 (立即到期)</span>
              </button>
            </div>

            {/* Custom Date Input */}
            <div className="space-y-1.5 pt-2 border-t border-white/5">
              <label className="text-xs text-slate-400">指定具体到期时间点：</label>
              <div className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  value={customVipDate}
                  onChange={(e) => setCustomVipDate(e.target.value)}
                  className="flex-1 bg-slate-900 border border-white/10 rounded-xl p-2 text-white text-xs font-mono focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  disabled={updatingVip || !customVipDate}
                  onClick={() => {
                    handleUpdateUserVip(vipManageUser.id, { vip_expires_at: customVipDate.replace('T', ' ') + ':00' });
                  }}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  确认设定
                </button>
              </div>
            </div>

            {/* Close */}
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setVipManageUser(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
