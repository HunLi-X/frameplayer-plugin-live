// 两个平台共用的类型

export type Platform = 'huya' | 'bili';

export interface Quality {
  /** 平台内部参数：虎牙 = ratio（0 为原画），B站 = qn（0 为默认） */
  id: string;
  label: string;
}

export interface RoomDetail {
  platform: Platform;
  roomId: string;
  title: string;
  streamer: string;
  cover?: string;
  category?: string;
  viewers?: string;
  live: boolean;
  qualities: Quality[];
}

export interface StreamUrl {
  url: string;
  /** 随影片请求发送的头（UA / Referer），交给 Film.headers */
  headers: Record<string, string>;
  /** 实际命中的清晰度 id */
  quality: string;
}

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 排序：虎牙把 ratio 0（原画）放最前，其余按数值倒序；B站按 qn 倒序 */
export function sortQualities(platform: Platform, list: Quality[]): Quality[] {
  if (platform === 'huya') {
    return [...list].sort((a, b) => {
      const na = Number(a.id), nb = Number(b.id);
      if (na === 0) return -1;
      if (nb === 0) return 1;
      return nb - na;
    });
  }
  return [...list].sort((a, b) => Number(b.id) - Number(a.id));
}
