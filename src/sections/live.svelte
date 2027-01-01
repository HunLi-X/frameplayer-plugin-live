<script lang="ts">
  import { t } from '@frameplayer/plugin';
  import { huyaPopular } from '../lib/huya';
  import type { Platform, RoomDetail } from '../lib/types';
  import RoomPage from '../RoomPage.svelte';

  let tab = $state<Platform>('huya');
  let input = $state('');
  let page = $state<{ platform: Platform; roomId: string } | null>(null);
  let inputError = $state('');

  const tabs = [
    { value: 'huya' as const, label: t('live.tab.huya') },
    { value: 'bili' as const, label: t('live.tab.bili') },
  ];

  const popular: Promise<RoomDetail[]> = $derived(tab === 'huya' ? huyaPopular() : Promise.resolve([]));

  /** 房间号 / 域名 / 完整链接 → 平台 + 房间号 */
  function parseRoom(text: string): { platform: Platform; roomId: string } | null {
    const raw = text.trim();
    if (!raw) return null;
    const huya = /(?:https?:\/\/)?(?:www\.)?huya\.com\/([A-Za-z0-9_-]+)/i.exec(raw);
    if (huya) return { platform: 'huya', roomId: huya[1] };
    const bili = /(?:https?:\/\/)?live\.bilibili\.com\/([0-9]+)/i.exec(raw);
    if (bili) return { platform: 'bili', roomId: bili[1] };
    const token = raw.replace(/^https?:\/\/.*\//, '');
    if (/^[0-9]+$/.test(token) || /^[A-Za-z0-9_-]{1,32}$/.test(token)) {
      return { platform: tab, roomId: token };
    }
    return null;
  }

  function openRoom() {
    inputError = '';
    const ref = parseRoom(input);
    if (!ref) {
      inputError = t('live.search.empty');
      return;
    }
    input = '';
    page = ref;
  }

  function cardPress(room: RoomDetail) {
    page = { platform: room.platform, roomId: room.roomId };
  }
</script>

{#if page}
  <RoomPage platform={page.platform} roomId={page.roomId} onback={() => (page = null)} />
{:else}
  <fp-stack gap="l">
    <fp-tabs value={tab} choices={tabs} label={t('live.tabs')} onchange={(e) => (tab = e.value as Platform)} />

    <fp-row justify="end" align="center">
      <fp-stack gap="s" grow>
        <fp-input
          value={input}
          label={t('live.input.label')}
          hint={t('live.input.hint')}
          error={inputError}
          placeholder="485503"
          oninput={(e) => (input = e.value)}
          onsubmit={openRoom}
        />
      </fp-stack>
      <fp-button kind="primary" icon="play" onpress={openRoom}>{t('live.open')}</fp-button>
    </fp-row>

    {#if tab === 'huya'}
      {#await popular}
        <fp-spinner label={t('live.popular')} />
      {:then rooms}
        {#if rooms.length}
          <fp-grid label={t('live.popular')} shape="wide">
            {#each rooms as room (room.roomId)}
              <fp-card
                id={`huya-${room.roomId}`}
                title={room.title || room.roomId}
                subtitle={room.streamer}
                image={room.cover}
                badge={room.category}
                onpress={() => cardPress(room)}
              />
            {/each}
          </fp-grid>
        {:else}
          <fp-message title={t('live.popularfailed')} kind="warn" icon="warn" />
        {/if}
      {:catch e}
        <fp-message title={t('live.popularfailed')} text={String(e?.message ?? e)} kind="warn" icon="warn" />
      {/await}
    {:else}
      <fp-message title={t('live.bili.list')} text={t('live.bili.listfailed')} kind="info" icon="info" />
    {/if}
  </fp-stack>
{/if}
