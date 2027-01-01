<script lang="ts">
  import { log, storage, t } from '@frameplayer/plugin';
  import { huyaDetail } from './lib/huya';
  import { biliDetail } from './lib/bili';
  import { bilibiliSessdata, huyaCookie, openLive, savedQuality } from './play';
  import type { Platform, RoomDetail } from './lib/types';

  let { platform, roomId, onback }: { platform: Platform; roomId: string; onback: () => void } = $props();

  let detail = $state<RoomDetail | null>(null);
  let loadError = $state('');
  let playError = $state('');
  let quality = $state('0');
  let busy = $state(false);

  const qChoices = $derived(
    (detail?.qualities ?? []).map((q) => ({ value: q.id, label: q.label })),
  );
  const facts = $derived.by(() => {
    const d = detail;
    if (!d) return [];
    const list: (string | { text: string; icon: 'people' })[] = [];
    if (d.streamer) list.push({ text: d.streamer, icon: 'people' });
    if (d.category) list.push(d.category);
    if (d.viewers) list.push(`${t('live.viewers')} ${d.viewers}`);
    return list.slice(0, 12);
  });

  $effect(() => {
    const p = platform;
    const id = roomId;
    let alive = true;
    detail = null;
    loadError = '';
    playError = '';
    (async () => {
      try {
        const sess = p === 'bili' ? await bilibiliSessdata() : await huyaCookie();
        const d = p === 'huya' ? await huyaDetail(id, sess) : await biliDetail(id, sess);
        if (!alive) return;
        detail = d;
        const saved = await savedQuality(p, id);
        quality = d.qualities.some((q) => q.id === saved) ? saved : (d.qualities[0]?.id ?? '0');
      } catch (e) {
        if (alive) loadError = String((e as Error)?.message ?? e);
      }
    })();
    return () => {
      alive = false;
    };
  });

  async function watch() {
    if (!detail || busy) return;
    busy = true;
    playError = '';
    try {
      await storage.set(`q.${platform}.${roomId}`, quality);
      await openLive(platform, roomId, quality);
    } catch (e) {
      const message = String((e as Error)?.message ?? e);
      log.error('观看失败:', message);
      playError = message;
    }
    busy = false;
  }
</script>

{#if loadError}
  <fp-detail title={roomId} back={t('live.back')} onback={onback}>
    <fp-message title={t('live.notfound')} text={loadError} kind="error" icon="warn" />
  </fp-detail>
{:else if !detail}
  <fp-detail title={roomId} back={t('live.back')} onback={onback}>
    <fp-spinner label={t('live.loading')} />
  </fp-detail>
{:else if !detail.live}
  <fp-detail
    title={detail.title || roomId}
    subtitle={detail.streamer}
    image={detail.cover}
    facts={facts}
    back={t('live.back')}
    onback={onback}
  >
    <fp-message title={t('live.offline')} text={t('live.offline.text')} kind="info" icon="clock" />
  </fp-detail>
{:else}
  <fp-detail
    title={detail.title || roomId}
    subtitle={detail.streamer}
    image={detail.cover}
    facts={facts}
    back={t('live.back')}
    onback={onback}
  >
    <fp-row align="center">
      {#if detail.qualities.length > 1}
        <fp-select
          label={t('live.quality')}
          value={quality}
          choices={qChoices}
          onchange={(e) => (quality = e.value)}
        />
      {/if}
      <fp-button kind="primary" icon="play" busy={busy} onpress={watch}>{t('live.watch')}</fp-button>
    </fp-row>
    {#if playError}
      <fp-text tone="error">{playError}</fp-text>
    {/if}
    {#if platform === 'bili' && detail.qualities.length}
      <fp-text tone="muted" size="s">{t('live.bili.hint')}</fp-text>
    {/if}
  </fp-detail>
{/if}
