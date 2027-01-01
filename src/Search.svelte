<script lang="ts">
  import { t } from '@frameplayer/plugin';
  import { huyaDetail } from './lib/huya';
  import { biliDetail } from './lib/bili';
  import { bilibiliSessdata, huyaCookie, openLive } from './play';
  import type { Platform, RoomDetail } from './lib/types';

  let { query = '' }: { query?: string } = $props();

  let results: RoomDetail[] = $state([]);
  let phase: 'idle' | 'busy' | 'done' | 'failed' = $state('idle');
  let playError = $state('');
  let playing = $state('');

  function parseQuery(text: string): { platform: Platform; roomId: string } | null {
    const raw = text.trim();
    if (!raw) return null;
    const huya = /(?:https?:\/\/)?(?:www\.)?huya\.com\/([A-Za-z0-9_-]+)/i.exec(raw);
    if (huya) return { platform: 'huya', roomId: huya[1] };
    const bili = /(?:https?:\/\/)?live\.bilibili\.com\/([0-9]+)/i.exec(raw);
    if (bili) return { platform: 'bili', roomId: bili[1] };
    const token = raw.replace(/^https?:\/\/.*\//, '');
    if (/^[0-9]+$/.test(token) || /^[A-Za-z0-9_-]{1,32}$/.test(token)) return { platform: 'huya', roomId: token };
    return null;
  }

  async function probe(ref: { platform: Platform; roomId: string }): Promise<RoomDetail | null> {
    try {
      const sess = ref.platform === 'bili' ? await bilibiliSessdata() : await huyaCookie();
      return ref.platform === 'huya' ? await huyaDetail(ref.roomId, sess) : await biliDetail(ref.roomId, sess);
    } catch {
      return null;
    }
  }

  $effect(() => {
    const q = query;
    let alive = true;
    const timer = setTimeout(async () => {
      if (!q.trim()) {
        if (alive) {
          phase = 'idle';
          results = [];
        }
        return;
      }
      if (alive) phase = 'busy';
      const ref = parseQuery(q);
      const found: RoomDetail[] = [];
      if (ref) {
        const one = await probe(ref);
        if (one) found.push(one);
      }
      // 纯数字时两个平台都试一下
      if (!found.length && /^[0-9]+$/.test(q.trim())) {
        for (const platform of ['bili', 'huya'] as Platform[]) {
          const one = await probe({ platform, roomId: q.trim() });
          if (one) found.push(one);
        }
      }
      if (!alive) return;
      results = found;
      phase = found.length ? 'done' : 'failed';
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  async function play(room: RoomDetail) {
    if (playing) return;
    playing = room.platform + room.roomId;
    playError = '';
    try {
      await openLive(room.platform, room.roomId);
    } catch (e) {
      playError = String((e as Error)?.message ?? e);
    }
    playing = '';
  }
</script>

{#if phase === 'idle'}
  <fp-message title={t('live.search.empty')} kind="info" icon="search" />
{:else if phase === 'busy'}
  <fp-spinner label={t('live.searching')} />
{:else if phase === 'failed'}
  <fp-message title={t('live.search.failed')} kind="warn" icon="warn" />
{:else}
  <fp-list label={t('section.live')} shape="wide">
    {#each results as room (room.platform + room.roomId)}
      <fp-card
        id={`s-${room.platform}-${room.roomId}`}
        title={room.title || room.roomId}
        subtitle={room.streamer}
        text={room.live ? room.category ?? '' : t('live.offline')}
        image={room.cover}
        badge={room.platform === 'huya' ? t('live.tab.huya') : t('live.tab.bili')}
        disabled={!room.live}
        onpress={() => play(room)}
      />
    {/each}
  </fp-list>
  {#if playError}
    <fp-text tone="error">{playError}</fp-text>
  {/if}
{/if}
