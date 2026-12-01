import { User, TaskItem, Provider, ProviderFetchModelsResult, SystemSettings, AvailableModels, AdminStats, AdminUserItem, AdminTaskListResponse, ChatConversation, ChatMessage, ChatModelItem, CDKItem, CDKStats, CDKListResponse, EditorClip, EditorProbeResult, EditorGalleryVideo, EditorMergeTaskResponse, AdminPage, AdminLogin, AdminConversation, AdminIPBan, AdminAccessEvent, InvitationListResponse, DirectMessage, ConversationSummary } from './types';

const TOKEN_KEY = 'suberguo_auth_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function removeToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(endpoint, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    removeToken();
    let kickMsg = '您尚未登录或登录已失效，请重新登录';
    try {
      const clone = response.clone();
      const txt = await clone.text();
      const errJson = JSON.parse(txt);
      if (errJson.detail) kickMsg = errJson.detail;
    } catch {}
    window.dispatchEvent(new CustomEvent('auth:unauthorized', { detail: { message: kickMsg } }));
  }

  if (!response.ok) {
    let errorMsg = `HTTP ${response.status}`;
    try {
      const rawText = await response.text();
      try {
        const errJson = JSON.parse(rawText);
        const detail = errJson.detail || errJson.message;
        if (detail === 'Not authenticated' || response.status === 401) {
          errorMsg = '您尚未登录或登录已失效，请先登录账号';
        } else {
          errorMsg = detail || errorMsg;
        }
      } catch {
        if (rawText && rawText.trim()) {
          const lower = rawText.toLowerCase();
          if (lower.includes('<html') || lower.includes('<!doctype')) {
            const titleMatch = rawText.match(/<title>(.*?)<\/title>/i);
            const title = titleMatch ? titleMatch[1].trim() : '';
            errorMsg = title ? `上游服务异常 (${title})` : `上游网络服务异常 (HTTP ${response.status})`;
          } else {
            const clean = rawText.replace(/<[^>]*>/g, '').trim();
            errorMsg = clean.length > 200 ? clean.slice(0, 200) + '...' : (clean || `HTTP ${response.status}`);
          }
        }
      }
    } catch {}
    throw new Error(errorMsg);
  }

  return response.json();
}

// Auth API
export const apiAuth = {
  registrationConfig: () => request<{ site_key: string; human_verification_required: boolean; require_invite_code: boolean; allow_registration: boolean }>('/api/auth/registration-config'),
  login: (data: { username: string; password: string }) =>
    request<{ access_token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  register: (data: { username: string; password: string; invite_code?: string; turnstile_token: string }) =>
    request<{ access_token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  me: () => request<User>('/api/auth/me'),
  heartbeat: () =>
    request<{ status: string; user_id: number }>('/api/auth/heartbeat', {
      method: 'POST',
    }),
  changePassword: (data: { old_password: string; new_password: string }) =>
    request<{ message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getLinuxDoConfig: () =>
    request<{ enabled: boolean; client_id: string; redirect_uri: string }>('/api/auth/linuxdo/config'),
  linuxdoRegister: (data: { temp_token: string; invite_code: string; turnstile_token?: string }) =>
    request<{ access_token: string; user: User }>('/api/auth/linuxdo/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  logout: () =>
    request<{ success: boolean; message: string }>('/api/auth/logout', {
      method: 'POST',
    }),
};

// Generation API
export const apiGenerate = {
  getModels: () => request<AvailableModels>('/api/generate/models'),
  generateImage: (
    data: {
      prompt: string;
      model: string;
      aspect_ratio: string;
      resolution: string;
      size?: string;
      reference_image?: string;
    },
    signal?: AbortSignal
  ) =>
    request<{ task_id: string; status: string; progress: number; result_url?: string; quota: any }>(
      '/api/generate/image',
      {
        method: 'POST',
        body: JSON.stringify(data),
        signal,
      }
    ),
  generateVideo: (data: {
    prompt: string;
    model: string;
    duration: number;
    aspect_ratio: string;
    resolution: string;
    reference_image?: string;
  }) =>
    request<{ task_id: string; status: string; progress: number; quota: any }>(
      '/api/generate/video',
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  getTask: (taskId: string, signal?: AbortSignal) => request<TaskItem>(`/api/generate/tasks/${taskId}`, { signal }),
  getActiveTasks: () => request<TaskItem[]>('/api/generate/tasks/active'),
  cancelTask: (taskId: string) =>
    request<{ status: string; message: string; quota: any }>(
      `/api/generate/tasks/${taskId}/cancel`,
      {
        method: 'POST',
      }
    ),
};

// Poll existing persisted tasks, rather than holding a generation request open at the CDN.
type PolledImageTask = Omit<TaskItem, 'status'> & { status: TaskItem['status'] | 'cancelled' };
export async function waitForImageTask(taskId: string, signal: AbortSignal): Promise<PolledImageTask> {
  const deadline = Date.now() + 15 * 60 * 1000;
  let failures = 0;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 15000);
    let task: PolledImageTask | undefined;
    try {
      task = await apiGenerate.getTask(taskId, controller.signal);
      failures = 0;
    } catch (error: any) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (++failures >= 6) throw new Error('任务状态查询连续失败，请稍后在作品库查看；不要重复提交。');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
    if (task) {
      if (task.status === 'completed') {
        if (!task.result_url) throw new Error('任务已完成但未返回图片地址');
        return task;
      }
      if (task.status === 'cancelled') return task;
      if (task.status === 'failed') throw new Error(task.error_message || '图片生成失败');
    }
    await new Promise<void>((resolve, reject) => {
      const abortWait = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abortWait);
        resolve();
      }, 2500);
      if (signal.aborted) abortWait();
      else signal.addEventListener('abort', abortWait, { once: true });
    });
  }
  throw new Error('图片任务等待已超过 15 分钟，请在作品库查看最终状态；不要重复提交。');
}

export function isMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 1 && /Macintosh|iPad/i.test(navigator.userAgent));
}

export async function downloadMedia(url: string, filename: string, onNotify?: (msg: string) => void) {
  let mimeType = 'application/octet-stream';
  if (filename.endsWith('.mp4') || url.includes('.mp4')) {
    mimeType = 'video/mp4';
    if (!filename.endsWith('.mp4')) filename += '.mp4';
  } else if (filename.endsWith('.png') || url.includes('.png')) {
    mimeType = 'image/png';
    if (!filename.endsWith('.png')) filename += '.png';
  } else if (filename.endsWith('.jpg') || filename.endsWith('.jpeg') || url.includes('.jpg') || url.includes('.jpeg')) {
    mimeType = 'image/jpeg';
    if (!filename.endsWith('.jpg') && !filename.endsWith('.jpeg')) filename += '.jpg';
  }

  const isMobile = isMobileDevice();

  try {
    const res = await fetch(url, { method: 'GET' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();

    // 1. Mobile devices (iOS Safari / Android):
    // Use Web Share API with File. On iOS Safari and Android, this triggers the native
    // system sheet where "存储图像" / "存储视频" directly saves the file to the mobile Photos Album (相册)!
    if (isMobile && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function') {
      try {
        const file = new File([blob], filename, { type: mimeType });
        if (navigator.canShare({ files: [file] })) {
          if (onNotify) {
            onNotify(mimeType === 'video/mp4' 
              ? '已调起系统菜单：请在弹出选项中点击「存储视频」，即可存入手机相册！' 
              : '已调起系统菜单：请在弹出选项中点击「存储图像」，即可存入手机相册！');
          }
          await navigator.share({
            files: [file],
            title: filename,
          });
          return;
        }
      } catch (shareErr: any) {
        if (shareErr.name === 'AbortError') {
          // User closed the share sheet, avoid duplicate download
          return;
        }
        console.warn('Mobile native share failed, falling back to direct download:', shareErr);
      }
    }

    // 2. Standard direct Blob download (Default for PC Desktop, or mobile fallback)
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => window.URL.revokeObjectURL(blobUrl), 10000);
    if (isMobile && onNotify) {
      onNotify('已启动下载（提示：在全屏预览时长按画面也可直接存入相册）');
    }
  } catch (err) {
    // 3. Fallback: direct anchor download or open in new tab
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

// Gallery API
export const apiGallery = {
  getGallery: (type?: string, page: number = 1, pageSize: number = 30) =>
    request<{ items: TaskItem[]; total: number; page: number; page_size: number }>(
      `/api/gallery?page=${page}&page_size=${pageSize}${type ? `&type=${type}` : ''}`
    ),
  deleteItem: (taskId: string) =>
    request<{ message: string }>(`/api/gallery/${taskId}`, { method: 'DELETE' }),
  batchDelete: (taskIds: string[]) =>
    request<{ message: string; deleted_ids: string[] }>('/api/gallery/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ task_ids: taskIds }),
    }),
  batchDownloadZip: async (taskIds: string[]) => {
    const token = getToken();
    const response = await fetch('/api/gallery/batch-download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ task_ids: taskIds }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.detail || '打包下载失败');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const disposition = response.headers.get('content-disposition');
    let filename = `suberguo_gallery_${Date.now()}.zip`;
    if (disposition && disposition.includes('filename=')) {
      const match = disposition.match(/filename="?([^";]+)"?/);
      if (match?.[1]) filename = match[1];
    }
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => window.URL.revokeObjectURL(url), 10000);
  },
};

// Prepare and optimize reference image for mobile & desktop before upload
export async function prepareImageForUpload(file: File): Promise<File> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  // Standard web formats and small files: pass directly
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext) && file.size <= 8 * 1024 * 1024) {
    return file;
  }

  // Mobile optimization: scale down massive phone photos (e.g. 15-30MB 48MP) to max 2048px and convert to JPEG
  try {
    if (typeof window !== 'undefined') {
      let bitmap: ImageBitmap | null = null;
      if ('createImageBitmap' in window) {
        bitmap = await createImageBitmap(file).catch(() => null);
      }
      if (bitmap) {
        const maxDim = 2048;
        let width = bitmap.width;
        let height = bitmap.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.92)
          );
          if (blob) {
            const cleanName = file.name.replace(/\.[^/.]+$/, '') + '.jpg';
            return new File([blob], cleanName, { type: 'image/jpeg' });
          }
        }
      }
    }
  } catch (e) {
    console.warn('prepareImageForUpload skipped:', e);
  }
  return file;
}

// Media API
export const apiMedia = {
  upload: async (file: File) => {
    const processedFile = await prepareImageForUpload(file);
    const formData = new FormData();
    formData.append('file', processedFile);
    return request<{ url: string; filename: string }>('/api/media/upload', {
      method: 'POST',
      body: formData,
    });
  },
};

// Admin API
export const apiAdmin = {
  accessContext: () => request<{ admin_id: number; ip: string | null; ip_source: string }>('/api/admin/access/context'),
  getLogins: (id: number, page = 1) => request<AdminPage<AdminLogin>>('/api/admin/users/' + id + '/logins?page=' + page),
  getConversations: (id: number, page = 1, search = '') =>
    request<AdminPage<AdminConversation>>('/api/admin/users/' + id + '/conversations?page=' + page + '&search=' + encodeURIComponent(search)),
  getMessages: (id: string, page = 1) =>
    request<AdminPage<ChatMessage>>('/api/admin/conversations/' + encodeURIComponent(id) + '/messages?page=' + page),
  setAccountBan: (id: number, banned: boolean, reason = '') =>
    request<{ message: string }>('/api/admin/users/' + id + '/ban', { method: 'PUT', body: JSON.stringify({ banned, reason }) }),
  getIPBans: (page = 1) => request<AdminPage<AdminIPBan>>('/api/admin/ip-bans?page=' + page),
  banIP: (ip: string, reason: string) =>
    request<{ message: string }>('/api/admin/ip-bans', { method: 'POST', body: JSON.stringify({ ip, reason }) }),
  unbanIP: (ip: string) =>
    request<{ message: string }>('/api/admin/ip-bans/' + encodeURIComponent(ip), { method: 'DELETE' }),
  getAccessEvents: (page = 1) => request<AdminPage<AdminAccessEvent>>('/api/admin/access/events?page=' + page),
  referenceBlob: async (id: string) => {
    const token = getToken();
    const response = await fetch('/api/admin/tasks/' + encodeURIComponent(id) + '/reference', {
      headers: token ? { Authorization: 'Bearer ' + token } : {}, cache: 'no-store',
    });
    if (response.status === 401) { removeToken(); window.dispatchEvent(new CustomEvent('auth:unauthorized')); }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || '参考图读取失败');
    }
    return response.blob();
  },
  getProviders: () => request<Provider[]>('/api/admin/providers'),
  createProvider: (data: Partial<Provider>) =>
    request<{ id: number; message: string }>('/api/admin/providers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateProvider: (id: number, data: Partial<Provider>) =>
    request<{ message: string }>(`/api/admin/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteProvider: (id: number) =>
    request<{ message: string }>(`/api/admin/providers/${id}`, {
      method: 'DELETE',
    }),
  testProvider: (id: number) =>
    request<{ status: string; message: string; models?: string[]; image_models?: string[]; video_models?: string[] }>(
      `/api/admin/providers/${id}/test`,
      { method: 'POST' }
    ),
  fetchProviderModels: (id: number) =>
    request<ProviderFetchModelsResult>(
      `/api/admin/providers/${id}/fetch-models`,
      { method: 'POST' }
    ),
  syncProviderModels: (id: number, models: string[]) =>
    request<{ status: string; message: string; supported_models: string[] }>(
      `/api/admin/providers/${id}/sync-models`,
      {
        method: 'POST',
        body: JSON.stringify({ models }),
      }
    ),
  getStats: () => request<AdminStats>('/api/admin/stats'),
  getUsers: () => request<AdminUserItem[]>('/api/admin/users'),
  getTasks: (params: {
    user_id?: number;
    type?: string;
    model?: string;
    status?: string;
    search?: string;
    page?: number;
    page_size?: number;
  } = {}) => {
    const query = new URLSearchParams();
    if (params.user_id !== undefined && params.user_id !== null) query.set('user_id', String(params.user_id));
    if (params.type) query.set('type', params.type);
    if (params.model) query.set('model', params.model);
    if (params.status) query.set('status', params.status);
    if (params.search) query.set('search', params.search);
    if (params.page) query.set('page', String(params.page));
    if (params.page_size) query.set('page_size', String(params.page_size));
    const qs = query.toString();
    return request<AdminTaskListResponse>(`/api/admin/tasks${qs ? `?${qs}` : ''}`);
  },
  deleteTask: (taskId: string) =>
    request<{ message: string }>(`/api/admin/tasks/${taskId}`, {
      method: 'DELETE',
    }),
  batchDeleteTasks: (taskIds: string[]) =>
    request<{ deleted_count: number; message: string }>('/api/admin/tasks/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ task_ids: taskIds }),
    }),
  updateUserQuota: (id: number, daily_quota?: number, bonus_quota?: number, add_bonus_quota?: number) =>
    request<{ message: string }>(`/api/admin/users/${id}/quota`, {
      method: 'PUT',
      body: JSON.stringify({ daily_quota, bonus_quota, add_bonus_quota }),
    }),
  updateUserVip: (id: number, data: {
    add_days?: number;
    set_days?: number;
    add_hours?: number;
    set_hours?: number;
    vip_expires_at?: string;
    is_permanent?: boolean;
    clear_vip?: boolean;
  }) =>
    request<{ success: boolean; message: string; vip_expires_at: string; vip_type: string }>(`/api/admin/users/${id}/vip`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  updateUserRole: (id: number, role: string) =>
    request<{ message: string }>(`/api/admin/users/${id}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    }),
  resetUserPassword: (id: number, new_password: string) =>
    request<{ message: string }>(`/api/admin/users/${id}/password`, {
      method: 'PUT',
      body: JSON.stringify({ new_password }),
    }),
  deleteUser: (id: number) =>
    request<{ message: string }>(`/api/admin/users/${id}`, {
      method: 'DELETE',
    }),
  getSettings: () => request<Record<string, string>>('/api/admin/settings'),
  updateSettings: (data: any) =>
    request<{ message: string }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};

// Chat API
export const apiChat = {
  getModels: () => request<{ models: ChatModelItem[]; default_model?: string }>('/api/chat/models'),
  getConversations: () => request<ChatConversation[]>('/api/chat/conversations'),
  createConversation: (data: { title?: string; system_role?: string; model?: string }) =>
    request<ChatConversation>('/api/chat/conversations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getMessages: (convId: string) => request<ChatMessage[]>(`/api/chat/conversations/${convId}/messages`),
  deleteConversation: (convId: string) =>
    request<{ message: string }>(`/api/chat/conversations/${convId}`, { method: 'DELETE' }),
  renameConversation: (convId: string, title: string) =>
    request<{ message: string }>(`/api/chat/conversations/${convId}`, {
      method: 'PUT',
      body: JSON.stringify({ title }),
    }),
  updateModel: (convId: string, model: string) =>
    request<{ message: string; model: string }>(`/api/chat/conversations/${convId}/model`, {
      method: 'PUT',
      body: JSON.stringify({ model }),
    }),
  uploadAttachment: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const token = getToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await fetch('/api/chat/attachments/upload', {
      method: 'POST',
      headers,
      body: formData,
    });
    if (!response.ok) {
      let errMsg = '上传解析失败';
      try {
        const errJson = await response.json();
        errMsg = errJson.detail || errJson.message || errMsg;
      } catch {}
      throw new Error(errMsg);
    }
    return (await response.json()) as import('./types').ChatAttachment;
  },
  streamChat: async (
    data: { conversation_id: string; message: string; model?: string; system_role?: string; attachments?: import('./types').ChatAttachment[] },
    onChunk: (content: string) => void,
    onDone: (fullReply: string, msgId?: string) => void,
    onError: (err: string) => void,
    signal?: AbortSignal
  ) => {
    const token = getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    try {
      const response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify(data),
        signal,
      });

      if (!response.ok) {
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent('auth:unauthorized'));
        }
        let errMsg = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          errMsg = errJson.detail || errJson.message || errMsg;
        } catch {}
        onError(errMsg);
        return;
      }

      if (!response.body) {
        onError('当前浏览器不支持流式传输');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';
      let msgId: string | undefined = undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (raw === '[DONE]') {
            onDone(accumulated, msgId);
            return;
          }
          try {
            const parsed = JSON.parse(raw);
            if (parsed.error) {
              onError(parsed.error);
              return;
            }
            if (parsed.content) {
              accumulated += parsed.content;
              onChunk(parsed.content);
            }
            if (parsed.message_id) {
              msgId = parsed.message_id;
            }
            if (parsed.full_reply) {
              accumulated = parsed.full_reply;
            }
          } catch {}
        }
      }

      onDone(accumulated, msgId);
    } catch (err: any) {
      if (err.name === 'AbortError') {
        onDone('', undefined);
      } else {
        onError(err.message || '网络连接异常');
      }
    }
  },
};

// CDK API
export const apiCdk = {
  redeem: (code: string) =>
    request<{
      success: boolean;
      message: string;
      quota_points: number;
      bonus_quota: number;
      remaining_quota: number;
    }>('/api/cdk/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  generate: (data: { count: number; quota_points: number; batch_name?: string; prefix?: string }) =>
    request<{
      success: boolean;
      count: number;
      quota_points: number;
      batch_name: string;
      codes: string[];
      raw_text: string;
    }>('/api/admin/cdk/generate', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  list: (params: { batch_name?: string; status?: string; search?: string; page?: number; page_size?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.batch_name) q.set('batch_name', params.batch_name);
    if (params.status) q.set('status', params.status);
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', params.page.toString());
    if (params.page_size) q.set('page_size', params.page_size.toString());
    const queryStr = q.toString() ? `?${q.toString()}` : '';
    return request<CDKListResponse>(`/api/admin/cdk/list${queryStr}`);
  },
  exportRaw: (params: { batch_name?: string; status?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.batch_name) q.set('batch_name', params.batch_name);
    if (params.status) q.set('status', params.status);
    const queryStr = q.toString() ? `?${q.toString()}` : '';
    return request<{ count: number; codes: string[]; raw_text: string }>(`/api/admin/cdk/export-raw${queryStr}`);
  },
  delete: (id: number) =>
    request<{ success: boolean; message: string }>(`/api/admin/cdk/${id}`, {
      method: 'DELETE',
    }),
};

// Invitation API
export const apiInvitation = {
  generate: (data: {
    duration_days: number;
    count: number;
    batch_name?: string;
    max_uses?: number;
    reward_quota?: number;
    prefix?: string;
  }) =>
    request<{
      success: boolean;
      count: number;
      duration_days: number;
      batch_name: string;
      max_uses: number;
      reward_quota: number;
      codes: string[];
      raw_text: string;
    }>('/api/admin/invitations/generate', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  list: (params: {
    batch_name?: string;
    status?: string;
    duration_days?: number;
    search?: string;
    page?: number;
    page_size?: number;
  } = {}) => {
    const q = new URLSearchParams();
    if (params.batch_name) q.set('batch_name', params.batch_name);
    if (params.status) q.set('status', params.status);
    if (params.duration_days) q.set('duration_days', params.duration_days.toString());
    if (params.search) q.set('search', params.search);
    if (params.page) q.set('page', params.page.toString());
    if (params.page_size) q.set('page_size', params.page_size.toString());
    const queryStr = q.toString() ? `?${q.toString()}` : '';
    return request<InvitationListResponse>(`/api/admin/invitations/list${queryStr}`);
  },
  exportRaw: (params: { batch_name?: string; status?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.batch_name) q.set('batch_name', params.batch_name);
    if (params.status) q.set('status', params.status);
    const queryStr = q.toString() ? `?${q.toString()}` : '';
    return request<{ count: number; codes: string[]; raw_text: string }>(`/api/admin/invitations/export-raw${queryStr}`);
  },
  delete: (id: number) =>
    request<{ success: boolean; message: string }>(`/api/admin/invitations/${id}`, {
      method: 'DELETE',
    }),
  redeem: (code: string) =>
    request<{
      success: boolean;
      message: string;
      duration_days: number;
      vip_expires_at: string;
      user: User;
    }>('/api/invitations/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
};

// Video Editor API
export const apiEditor = {
  upload: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return request<{
      url: string;
      poster_url?: string;
      filename: string;
      duration: number;
      width: number;
      height: number;
    }>('/api/editor/upload', {
      method: 'POST',
      body: formData,
    });
  },
  probe: (video_url: string) =>
    request<EditorProbeResult>('/api/editor/probe', {
      method: 'POST',
      body: JSON.stringify({ video_url }),
    }),
  trim: (data: { video_url: string; start_time: number; end_time: number }) =>
    request<{
      clip_id: string;
      url: string;
      poster_url?: string;
      duration: number;
      start_time: number;
      end_time: number;
    }>('/api/editor/trim', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  merge: (data: {
    clips: Array<{ video_url: string; start_time?: number; end_time?: number; title?: string }>;
    aspect_ratio: string;
    title?: string;
  }) =>
    request<EditorMergeTaskResponse>('/api/editor/merge', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getTask: (task_id: string) =>
    request<TaskItem>(`/api/editor/tasks/${task_id}`),
  getMyVideos: () =>
    request<Array<{ id: string; prompt: string; result_url: string; created_at: string }>>('/api/editor/my-videos'),
};

export const messageApi = {
  getUnreadCount: () =>
    request<{
      unread_count: number;
      direct_unread?: number;
      broadcast_unread?: number;
      latest_broadcast?: { id: number; content: string; created_at: string } | null;
    }>('/api/messages/unread-count'),
  getConversations: (search?: string) =>
    request<{ conversations: ConversationSummary[]; total_unread: number }>(
      `/api/messages/conversations${search ? `?search=${encodeURIComponent(search)}` : ''}`
    ),
  getHistory: (userId?: number) =>
    request<{ messages: DirectMessage[]; partner?: { id: number; username: string; role: string } }>(
      `/api/messages/history${userId ? `?with_user_id=${userId}&user_id=${userId}` : ''}`
    ),
  sendMessage: (content: string, recipientId?: number, messageType: string = 'direct') =>
    request<{ success: boolean; message: DirectMessage }>('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify({
        content,
        recipient_id: recipientId,
        message_type: messageType,
      }),
    }),
  broadcast: (content: string) =>
    request<{ success: boolean; message?: string; sent_count: number }>('/api/messages/broadcast', {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  markBroadcastRead: (broadcastId?: number) =>
    request<{ success: boolean }>('/api/messages/mark-broadcast-read', {
      method: 'POST',
      body: JSON.stringify({ broadcast_id: broadcastId }),
    }),
};




