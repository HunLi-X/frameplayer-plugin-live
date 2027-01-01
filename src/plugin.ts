import { definePlugin, log, player, type Film, type PlaybackEvent, type Refusal } from '@frameplayer/plugin';
import Live from './sections/live.svelte';
import Settings from './Settings.svelte';
import Search from './Search.svelte';
import { flipStreamFormat, resolveLive } from './play';
import type { Platform } from './lib/types';

/**
 * 历史记录 / 队列里再次播放时，播放器带着 key 和 source 调 open，
 * 这里重新解析一次新的播放地址（直播地址是短时效的，绝不能缓存复用）。
 * 从 section 里点“观看”则直接 player.open，不经过这里。
 */
export default definePlugin({
  async open({ key, source }): Promise<Film | Refusal> {
    try {
      const platform = source as Platform;
      if (platform !== 'huya' && platform !== 'bili') {
        return { refused: 'unavailable' };
      }
      const { stream, title } = await resolveLive(platform, key);
      return {
        key,
        source: platform,
        url: stream.url,
        title,
        headers: stream.headers,
        startAt: 0,
        shareable: true,
      };
    } catch (e) {
      const message = String((e as Error)?.message ?? e);
      log.warn('open failed:', message);
      if (message.includes('未开播')) return { refused: 'unavailable', action: { section: 'live' } };
      if (message.includes('Cookie') || message.includes('SESSDATA')) {
        return { refused: 'sign-in', action: 'settings' };
      }
      return { refused: 'network', action: 'retry' };
    }
  },

  /**
   * 直播流的地址是短时效签名 URL（wsTime 到期 / 断线重连会失效）。
   * 播放开场失败（failed）时，重新解析一次新地址并原位替换（player.replace），
   * 等同于网页播放器内部“令牌过期就重新取令牌重签”的机制。
   * replace 的契约允许“该 session failed 之后无按键调用一次”，每个 session 只试一次；
   * 同一个房间两次重连之间留 60 秒冷却，避免房间真下线时反复重试。
   */
  playback(event: PlaybackEvent): void {
    if (event.type !== 'failed') return;
    const platform = event.source;
    if (platform !== 'huya' && platform !== 'bili') return;
    if (retriedSessions.has(event.session)) return;
    const roomKey = `${platform}:${event.key}`;
    if (Date.now() - (lastRecovery.get(roomKey) ?? 0) < 60000) return;

    retriedSessions.add(event.session);
    lastRecovery.set(roomKey, Date.now());
    void (async () => {
      try {
        // FLV 播放失败时翻转成 HLS 再试，反之亦然
        await flipStreamFormat(platform, event.key);
        const { stream, title } = await resolveLive(platform, event.key);
        await player.replace(event.session, {
          key: event.key,
          source: platform,
          url: stream.url,
          title,
          headers: stream.headers,
          startAt: 0,
          shareable: true,
        });
        log.info('live stream recovered:', roomKey);
      } catch (e) {
        log.warn('live stream recovery failed:', (e as Error)?.message ?? e);
      }
    })();
  },

  /** 打印一次播放器能力：containers 里有没有 flv 是"看不了"排查的第一线索 */
  async start(): Promise<void> {
    try {
      const caps = await player.capabilities();
      log.info(
        '播放器能力:',
        JSON.stringify({
          containers: caps.containers,
          streams: caps.streams,
          video: caps.video.slice(0, 10),
          max: caps.maxResolution,
        }),
      );
    } catch (e) {
      log.warn('capabilities 读取失败:', (e as Error)?.message ?? e);
    }
  },

  sections: { live: Live },
  settings: Settings,
  search: Search,
});

const retriedSessions = new Set<number>();
const lastRecovery = new Map<string, number>();
