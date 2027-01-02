// 虎牙直播取流
//
// 原理（与开源项目 streamlink 的 huya 插件同一套思路）：
// 1. 房间页 https://www.huya.com/<房间号或域名> 的 hyPlayerConfig 里带着直播数据。
//    新版页面 stream 是直接内嵌的 JSON 对象（stream.data[0].gameLiveInfo /
//    gameStreamInfoList，vMultiStreamInfo 是清晰度档位）；旧版是 base64 字符串，都兼容。
// 2. gameStreamInfoList 里每条是一个 CDN 线路（AL/TX/HS…），带 sFlvUrl / sHlsUrl
//    与 antiCode 参数（fm / wsTime / ctype / fs）。
// 3. wsSecret 签名：fm base64 解码取第一个下划线段 → 两轮 MD5 拼出 wsSecret，
//    拼进 URL 即可播放；ratio=<码率> 选择清晰度（0 = 原画/蓝光）。
// 接口随时可能变化，签名算法以 streamlink 的 src/streamlink/plugins/huya.py 为准校准。

import { md5 } from './md5';
import { BROWSER_UA, sortQualities, type Quality, type RoomDetail, type StreamUrl } from './types';

// 「蓝光30M」档识别。网页有时把这一档的 iBitRate 标成 0（与主播源流同值），
// 真实取流要用 ratio=30000 的 H.264 转码流 —— 参考 snowlove12/huya-quality
// （GPL-3.0）与原生 SDK 的行为：ratio / codec 不参与 wsSecret 签名。
const TRUE30 = /(?:^|[^\d])30\s*M(?:\b|$)/i;
// HDR / HEVC 专属档位（如 4K HDR=20100、2K HDR=14100、HDR(10M)=4200，页面常带 iCompatibleFlag=24576）
// 服务端只提供 H.265 流，不带 codec=265 时 AL 返回 404、HS/TX 超时无响应。
const NEED_HEVC = /hdr|hevc|265|杜比|臻彩/i;

function mediaHeaders(cookie?: string): Record<string, string> {
  return { 'user-agent': BROWSER_UA, referer: 'https://www.huya.com/', ...(cookie ? { cookie } : {}) };
}

interface HuyaStreamInfo {
  sCdnType?: string;
  sStreamName?: string;
  sFlvUrl?: string;
  sFlvUrlSuffix?: string;
  sFlvAntiCode?: string;
  sHlsUrl?: string;
  sHlsUrlSuffix?: string;
  sHlsAntiCode?: string;
}

interface HuyaPage {
  detail: RoomDetail;
  streams: HuyaStreamInfo[];
  /** 每个清晰度档位对应的强制编码参数（如 HDR 档必须 codec=265，真30M 档 codec=264） */
  codecs: Record<string, '264' | '265'>;
}

/** 从 hyPlayerConfig 里解出 stream 数据：兼容旧版 "stream":"base64" 与新版 stream: {...} */
function extractStream(html: string): any {
  const old = /"stream":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (old) {
    const text = JSON.parse(`"${old[1]}"`) as string;
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed);
    return JSON.parse(atob(trimmed));
  }
  const key = /stream:\s*\{/.exec(html);
  if (!key) return undefined;
  const start = key.index + key[0].length - 1; // 指向 '{'
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(start, i + 1));
    }
  }
  return undefined;
}

async function fetchRoomPage(room: string, cookie?: string): Promise<HuyaPage> {
  const res = await fetch(`https://www.huya.com/${encodeURIComponent(room)}`, {
    headers: cookie ? { 'user-agent': BROWSER_UA, cookie } : { 'user-agent': BROWSER_UA },
  });
  if (!res.ok) throw new Error(`huya http ${res.status}`);
  const html = await res.text();

  const stream = extractStream(html);
  if (!stream) throw new Error('房间不存在或页面结构已变化');

  // 新版：stream.data[0] 才是房间；旧版：字段直接在根上
  const node = Array.isArray(stream?.data) ? (stream.data[0] ?? {}) : stream;
  const info = node?.gameLiveInfo ?? {};
  const streams: HuyaStreamInfo[] = node?.gameStreamInfoList ?? [];
  const live = streams.length > 0;

  const ladders: Quality[] = [];
  const codecs: Record<string, '264' | '265'> = {};
  if (live) {
    // 清晰度档位：[{ iBitRate, sDisplayName, iCompatibleFlag, iHEVCBitRate }]，iBitRate 0 = 原画/蓝光
    const vm: any[] = stream?.vMultiStreamInfo ?? node?.vMultiStreamInfo ?? [];
    const seen = new Set<string>();
    for (const item of vm) {
      const name = String(item?.sDisplayName ?? '');
      let bit = Number(item?.iBitRate ?? 0) || 0;
      const hevcBit = Number(item?.iHEVCBitRate ?? 0) || 0;
      // 蓝光30M 被网页标成 0 时，按档位名修正为真实码率，否则会和原画合并
      if (bit === 0 && TRUE30.test(name)) bit = 30000;
      else if (bit === 0 && hevcBit > 0) bit = hevcBit;
      const id = String(bit);
      if (seen.has(id)) continue;
      seen.add(id);
      if (bit === 30000) {
        codecs[id] = '264';
      } else if (Number(item?.iCompatibleFlag ?? 0) > 0 || NEED_HEVC.test(name)) {
        codecs[id] = '265';
      }
      ladders.push({ id, label: bit === 0 ? '原画' : name || `${bit} kbps` });
    }
    if (!ladders.length) ladders.push({ id: '0', label: '原画' });
  }

  const detail: RoomDetail = {
    platform: 'huya',
    roomId: room,
    title: String(info.roomName || info.contentIntro || info.introduction || room),
    streamer: String(info.nick ?? ''),
    cover: info.screenshot ? String(info.screenshot).replace(/^http:/, 'https:') : undefined,
    category: info.gameFullName ? String(info.gameFullName) : undefined,
    viewers: info.attendeeCount ? String(info.attendeeCount) : undefined,
    live,
    qualities: sortQualities('huya', ladders),
  };
  return { detail, streams, codecs };
}

function pickCdn(streams: HuyaStreamInfo[], prefer?: string, format: 'flv' | 'hls' = 'flv'): HuyaStreamInfo | undefined {
  // 实测（2027-01）：AL/TX 线路会 302 到外部 CDN（mobgslb.tbcache.com / bytefcdnrd.com 等），
  // HS 线路直连 200 且 FLV/HLS 都可用 —— HS 优先，其次 hw/tx/al（重定向域名已加进 mediaHosts 兜底）。
  const usable = streams.filter((s) =>
    format === 'hls'
      ? Boolean(s.sHlsUrl && s.sStreamName && s.sHlsAntiCode)
      : Boolean(s.sFlvUrl && s.sStreamName && s.sFlvAntiCode),
  );
  if (!usable.length) return undefined;
  if (prefer) {
    const wanted = usable.find((s) => (s.sCdnType ?? '').toLowerCase().includes(prefer.toLowerCase()));
    if (wanted) return wanted;
  }
  return (
    usable.find((s) => /hs/i.test(s.sCdnType ?? '')) ??
    usable.find((s) => /hw/i.test(s.sCdnType ?? '')) ??
    usable.find((s) => /tx/i.test(s.sCdnType ?? '')) ??
    usable[0]
  );
}

/**
 * 用 antiCode 参数算出 wsSecret 并拼出播放地址。ratio=null 表示不带 ratio 参数（HLS）。
 *
 * 关键规则（2027-01 实测 AL/TX/HS 三线 FLV & HLS）：
 * 1. wsSecret 必须用不带扩展名的 sStreamName（带 .flv/.m3u8 会导致 403 或 HLS 刷新失败）。
 * 2. URL 必须带 u=<uid>（不能是 uid=），且满足 u 非 0、$0 === u、seqid === u + Date.now()；
 *    否则虎牙 CDN 虽返回 HTTP 200，但仅吐出约 7 秒的 GOP 缓存后立刻 EOF 断流（非实时）。
 * 3. 页面原始 wsTime 有效期仅约 5 分钟，这里续期到至少当前时间 + 6 小时，避免长看断流。
 */
export function signStreamUrl(
  base: string,
  streamName: string,
  antiCode: string,
  ratio: number | null,
  codec?: '264' | '265',
): string {
  const params = new URLSearchParams(antiCode);
  const fm = params.get('fm') ?? '';
  const origWsTime = params.get('wsTime') ?? '';
  const ctype = params.get('ctype') ?? '';
  const fs = params.get('fs') ?? '';
  const t = params.get('t') || '100';

  const minExp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const origExp = Number.parseInt(origWsTime, 16);
  const wsTime = Number.isFinite(origExp) && origExp >= minExp ? origWsTime : minExp.toString(16);

  const uid = 12340000 + Math.floor(Math.random() * 10000);
  const seqid = uid + Date.now();
  const hash = md5(`${seqid}|${ctype}|${t}`);

  let secretInput = `ws_secret_${uid}_${streamName}_${hash}_${wsTime}`;
  try {
    const decoded = atob(fm);
    if (decoded.includes('$0')) {
      secretInput = decoded
        .replace('$0', () => String(uid))
        .replace('$1', () => streamName)
        .replace('$2', () => hash)
        .replace('$3', () => wsTime);
    } else {
      const prefix = decoded.split('_')[0] || 'ws_secret';
      secretInput = `${prefix}_${uid}_${streamName}_${hash}_${wsTime}`;
    }
  } catch {
    // fm 缺失或非 base64：用默认前缀
  }
  const wsSecret = md5(secretInput);

  const q = new URLSearchParams({
    wsSecret,
    wsTime,
    seqid: String(seqid),
    ctype,
    ver: '1',
    fs,
    t,
    fm,
    u: String(uid),
  });
  // FLV：ratio 换清晰度；真30M（30000）强制 H.264，HDR 档（如 4K HDR/2K HDR）必须带 codec=265。
  // 实测 ratio/codec 不参与 FLV 的 wsSecret 签名；但 HLS 带非 0 ratio 会 403，
  // 所以 format='hls' 时不带 ratio（传 null）。
  if (ratio !== null) {
    q.set('ratio', String(ratio));
    const effectiveCodec = codec ?? (ratio === 30000 ? '264' : undefined);
    if (effectiveCodec) q.set('codec', effectiveCodec);
  }
  return `${base}?${q.toString()}`;
}

/** 解析房间，返回详情 + 可用清晰度。cookie：观众自己的虎牙登录 Cookie（可选） */
export async function huyaDetail(room: string, cookie?: string): Promise<RoomDetail> {
  return (await fetchRoomPage(room, cookie)).detail;
}

export interface PlayResult {
  stream: StreamUrl;
  detail: RoomDetail;
}

/**
 * 一次解析同时拿到详情 + 播放地址。
 * format='flv'（默认）：ratio 进 URL 换清晰度（实测 HS 线路全档可用）。
 * format='hls'：HS 线路可直连，但 HLS 的 ratio 参与签名（实测带 ratio 即 403），
 *              只能取默认档，作为播放器不支持 FLV 容器时的自动备胎。
 * cookie：观众自己的虎牙登录 Cookie，随取流请求发送，用于解锁登录档位。
 */
export async function huyaPlay(
  room: string,
  qualityId = '0',
  prefer?: string,
  cookie?: string,
  format: 'flv' | 'hls' = 'flv',
): Promise<PlayResult> {
  const { detail, streams, codecs } = await fetchRoomPage(room, cookie);
  if (!detail.live) throw new Error('房间未开播');

  const cdn = pickCdn(streams, prefer, format);
  if (!cdn) throw new Error('所有线路都没有可用的流');

  if (format === 'hls') {
    if (!cdn.sHlsUrl || !cdn.sStreamName) throw new Error('该线路没有 HLS 流');
    const suffix = cdn.sHlsUrlSuffix || 'm3u8';
    const fileName = `${cdn.sStreamName}.${suffix}`;
    const base = cdn.sHlsUrl.replace(/^http:/, 'https:');
    return {
      stream: {
        url: signStreamUrl(`${base}/${fileName}`, cdn.sStreamName, cdn.sHlsAntiCode ?? '', null),
        headers: mediaHeaders(cookie),
        quality: '',
      },
      detail,
    };
  }

  if (cdn.sFlvUrl && cdn.sStreamName) {
    const suffix = cdn.sFlvUrlSuffix || 'flv';
    const fileName = `${cdn.sStreamName}.${suffix}`;
    const base = cdn.sFlvUrl.replace(/^http:/, 'https:');
    const ratio = Number(qualityId) || 0;
    const codec = codecs[qualityId] ?? (ratio === 30000 ? '264' : undefined);
    return {
      stream: {
        url: signStreamUrl(`${base}/${fileName}`, cdn.sStreamName, cdn.sFlvAntiCode ?? '', ratio, codec),
        headers: mediaHeaders(cookie),
        quality: qualityId,
      },
      detail,
    };
  }
  throw new Error('没有可用的流');
}

/** 只取播放地址 */
export async function huyaStream(
  room: string,
  qualityId = '0',
  prefer?: string,
  cookie?: string,
  format: 'flv' | 'hls' = 'flv',
): Promise<StreamUrl> {
  return (await huyaPlay(room, qualityId, prefer, cookie, format)).stream;
}

/** 热门直播列表（社区接口，随时可能失效；失败就让观众直接输入房间号） */
export async function huyaPopular(page = 1): Promise<RoomDetail[]> {
  const res = await fetch(
    `https://www.huya.com/cache.php?m=LiveList&do=getLiveListByPage&tagAll=0&page=${page}`,
    { headers: { 'user-agent': BROWSER_UA } },
  );
  const json: any = await res.json();
  const rows: any[] = json?.data?.datas ?? [];
  return rows.map((r) => ({
    platform: 'huya' as const,
    roomId: String(r.profileRoom ?? r.roomId ?? ''),
    title: String(r.roomName ?? ''),
    streamer: String(r.nick ?? ''),
    cover: r.screenshot ? String(r.screenshot).replace(/^http:/, 'https:') : undefined,
    category: r.gameFullName ? String(r.gameFullName) : undefined,
    viewers: r.gameActivityCount ? String(r.gameActivityCount) : undefined,
    live: true,
    qualities: [],
  }));
}
