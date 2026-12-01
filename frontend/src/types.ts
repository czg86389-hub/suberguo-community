export interface User {
  id: number;
  username: string;
  role: 'admin' | 'user';
  daily_quota: number;
  used_quota_today: number;
  bonus_quota?: number;
  daily_remaining?: number;
  total_remaining?: number;
  remaining_quota: number;
  vip_expires_at?: string | null;
  vip_type?: string | null;
  is_vip?: boolean;
  vip_remaining_label?: string;
  vip_remaining_seconds?: number;
  unlimited?: boolean;
}


export interface TaskItem {
  id: string;
  type: 'image' | 'video';
  model: string;
  prompt: string;
  parameters?: string | Record<string, any>;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  progress: number;
  result_url?: string;
  error_message?: string;
  created_at: string;
}

export interface Provider {
  id: number;
  name: string;
  base_url: string;
  api_key: string;
  supported_models: string[];
  priority: number;
  is_active: boolean;
  is_admin_only?: boolean;
}

export interface ProviderFetchModelsResult {
  status: string;
  message: string;
  total_count: number;
  all_models: string[];
  image_models: string[];
  video_models: string[];
  other_models: string[];
}

export interface SystemSettings {
  default_daily_quota: string;
  image_quota_cost: string;
  video_quota_cost: string;
  chat_quota_cost?: string;
  default_chat_model?: string;
  force_image_model?: string;
  text_to_image_model?: string;
  image_to_image_model?: string;
  default_video_model?: string;
  allow_registration: string;
  max_registered_users?: string;
  linuxdo_enabled?: string;
  linuxdo_client_id?: string;
  linuxdo_client_secret?: string;
  linuxdo_redirect_uri?: string;
}

export type ChatRole = 'director' | 'ecommerce' | 'general';

export interface ChatModelItem {
  id: string;
  name: string;
  provider: string;
  badge: string;
  description: string;
}

export interface ChatConversation {
  id: string;
  user_id: number;
  title: string;
  system_role: ChatRole;
  model: string;
  created_at: string;
  updated_at: string;
}

export interface ChatAttachment {
  id: string;
  original_name: string;
  file_name?: string;
  stored_filename: string;
  file_size: number;
  file_type: string;
  char_count?: number;
  summary?: string;
  parsed_text?: string;
  truncated?: boolean;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: ChatAttachment[];
  created_at?: string;
  isStreaming?: boolean;
}

export interface AvailableModels {
  image_models: string[];
  video_models: string[];
  image_quota_cost?: number;
  video_quota_cost?: number;
  force_image_model?: string;
  text_to_image_model?: string;
  image_to_image_model?: string;
  default_video_model?: string;
}

export interface AdminUserItem {
  id: number;
  username: string;
  role: 'admin' | 'user';
  daily_quota: number;
  used_quota_today: number;
  daily_remaining?: number;
  bonus_quota?: number;
  total_remaining?: number;
  remaining_quota: number;
  last_reset_date: string;
  created_at: string;
  image_count: number;
  video_count: number;
  total_quota_spent: number;
  is_online?: boolean;
  online_status?: 'online' | 'away' | 'offline';
  last_active_at?: string | null;
  last_active_seconds_ago?: number | null;
  is_banned?: boolean;
  ban_reason?: string;
  banned_at?: string | null;
  last_login_ip?: string | null;
  last_login_at?: string | null;
  vip_expires_at?: string | null;
  vip_type?: string | null;
  is_vip?: boolean;
  vip_remaining_label?: string;
}

export interface ModelUsageStat {
  model: string;
  total_count: number;
  completed_count: number;
  failed_count: number;
}

export interface AdminStats {
  total_users: number;
  online_users?: number;
  total_images: number;
  total_videos: number;
  today_images: number;
  today_videos: number;
  active_tasks: number;
  total_quota_spent: number;
  today_quota_spent: number;
  total_bonus_quota?: number;
  image_models_usage: ModelUsageStat[];
  video_models_usage: ModelUsageStat[];
  recent_tasks: {
    id: string;
    type: 'image' | 'video';
    model: string;
    prompt: string;
    status: string;
    result_url?: string;
    created_at: string;
    username: string;
  }[];
}

export interface AdminTaskItem {
  id: string;
  user_id: number;
  username: string;
  type: 'image' | 'video';
  model: string;
  prompt: string;
  parameters?: Record<string, any>;
  has_reference_image?: boolean;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  result_url?: string;
  error_message?: string;
  quota_spent: number;
  created_at: string;
}

export interface AdminTaskListResponse {
  items: AdminTaskItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface AdminPage<T> { items: T[]; total: number; page: number; page_size: number }
export interface AdminLogin {
  id: number; ip: string | null; ip_source: string; method: string; created_at: string;
  ip_banned: boolean; ban_reason?: string;
}
export interface AdminConversation extends ChatConversation { message_count: number }
export interface AdminIPBan { ip: string; reason: string; banned_at: string; admin_username?: string }
export interface AdminAccessEvent {
  id: number; action: string; admin_id: number; admin_username?: string; target_user_id?: number;
  target_username?: string; target: string; detail: string; ip?: string; created_at: string;
}

export interface CDKItem {
  id: number;
  code: string;
  quota_points: number;
  batch_name: string | null;
  status: 'unused' | 'used';
  created_at: string;
  used_at: string | null;
  used_by_user_id: number | null;
  used_by_username?: string | null;
  used_by_linuxdo_username?: string | null;
}

export interface CDKStats {
  total_all: number;
  total_unused: number;
  total_used: number;
  total_quota_all: number;
  total_quota_redeemed: number;
}

export interface CDKListResponse {
  items: CDKItem[];
  total: number;
  page: number;
  page_size: number;
  stats: CDKStats;
  batches: string[];
}

export interface EditorClip {
  id: string;
  video_url: string;
  poster_url?: string;
  start_time: number;
  end_time: number;
  duration: number;
  title?: string;
}

export interface EditorProbeResult {
  video_url: string;
  duration: number;
  width: number;
  height: number;
  has_audio: boolean;
  poster_url?: string | null;
}

export interface EditorGalleryVideo {
  id: string;
  prompt: string;
  result_url: string;
  created_at: string;
  poster_url?: string | null;
}

export interface EditorMergeTaskResponse {
  task_id: string;
  status: string;
  message: string;
}

export interface InvitationItem {
  id: number;
  code: string;
  batch_name: string | null;
  duration_days?: number;
  max_uses: number;
  used_count: number;
  reward_quota: number;
  status: 'active' | 'used';
  created_at: string;
  used_at: string | null;
  used_by_user_id: number | null;
  used_by_username?: string | null;
}

export interface InvitationStats {
  total_all: number;
  total_active: number;
  total_used: number;
  total_used_count: number;
}

export interface InvitationListResponse {
  items: InvitationItem[];
  total: number;
  page: number;
  page_size: number;
  stats: InvitationStats;
  batches: string[];
}

export interface DirectMessage {
  id: number;
  sender_id: number;
  recipient_id: number | null;
  sender_username: string;
  sender_role: string;
  message_type: 'direct' | 'broadcast';
  content: string;
  is_read: boolean;
  created_at: string;
  is_from_me: boolean;
}

export interface ConversationSummary {
  user_id: number;
  username: string;
  role: string;
  last_message: string;
  last_message_at: string;
  unread_count: number;
}


