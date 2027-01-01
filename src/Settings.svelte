<script lang="ts">
  import { secrets, storage, t } from '@frameplayer/plugin';

  let sess = $state('');
  let huyaCookieValue = $state('');
  let message = $state('');
  let huyaMessage = $state('');
  let ok = $state(false);
  let saving = $state(false);

  const cdnChoices = [
    { value: 'auto', label: '自动 / Auto' },
    { value: 'al', label: '阿里 AL' },
    { value: 'tx', label: '腾讯 TX' },
    { value: 'hs', label: 'HS' },
    { value: 'hw', label: '华为 HW' },
  ];
  let cdn = $state('auto');

  $effect(() => {
    (async () => {
      try {
        const saved = await secrets.get('bili-sessdata');
        if (saved) sess = saved;
      } catch {
        // 可选权限未开启
      }
      try {
        const savedCdn = await storage.get('huya-cdn');
        if (typeof savedCdn === 'string' && savedCdn) cdn = savedCdn;
      } catch {
        // storage 未允许
      }
      try {
        const savedHuya = await secrets.get('huya-cookie');
        if (savedHuya) huyaCookieValue = savedHuya;
      } catch {
        // 可选权限未开启
      }
    })();
  });

  async function saveSess() {
    saving = true;
    ok = false;
    message = '';
    try {
      await secrets.set('bili-sessdata', sess.trim());
      ok = true;
      message = t('settings.sess.saved');
    } catch {
      message = t('settings.sess.failed');
    }
    saving = false;
  }

  async function saveHuya() {
    saving = true;
    huyaMessage = '';
    try {
      await secrets.set('huya-cookie', huyaCookieValue.trim());
      huyaMessage = t('settings.sess.saved');
    } catch {
      huyaMessage = t('settings.sess.failed');
    }
    saving = false;
  }

  async function clearHuya() {
    saving = true;
    huyaMessage = '';
    try {
      await secrets.remove('huya-cookie');
      huyaCookieValue = '';
      huyaMessage = t('settings.sess.cleared');
    } catch {
      huyaMessage = t('settings.sess.failed');
    }
    saving = false;
  }

  async function clearSess() {
    saving = true;
    ok = false;
    message = '';
    try {
      await secrets.remove('bili-sessdata');
      sess = '';
      ok = true;
      message = t('settings.sess.cleared');
    } catch {
      message = t('settings.sess.failed');
    }
    saving = false;
  }

  async function changeCdn(e: { value: string }) {
    cdn = e.value;
    try {
      await storage.set('huya-cdn', e.value === 'auto' ? undefined : e.value);
    } catch {
      // 存不进就用会话内的选择
    }
  }
</script>

<fp-stack gap="l" narrow>
  <fp-input
    value={sess}
    label={t('settings.sess.label')}
    hint={t('settings.sess.hint')}
    kind="password"
    oninput={(e) => (sess = e.value)}
  />
  <fp-row>
    <fp-button kind="primary" busy={saving} onpress={saveSess}>{t('settings.sess.save')}</fp-button>
    <fp-button busy={saving} onpress={clearSess}>{t('settings.sess.clear')}</fp-button>
  </fp-row>
  {#if message}
    <fp-text tone={ok ? 'ok' : 'error'}>{message}</fp-text>
  {/if}

  <fp-divider />

  <fp-input
    value={huyaCookieValue}
    label={t('settings.huyacookie.label')}
    hint={t('settings.huyacookie.hint')}
    kind="password"
    oninput={(e) => (huyaCookieValue = e.value)}
  />
  <fp-row>
    <fp-button kind="primary" busy={saving} onpress={saveHuya}>{t('settings.sess.save')}</fp-button>
    <fp-button busy={saving} onpress={clearHuya}>{t('settings.sess.clear')}</fp-button>
  </fp-row>
  {#if huyaMessage}
    <fp-text tone={huyaMessage === t('settings.sess.failed') ? 'error' : 'ok'}>{huyaMessage}</fp-text>
  {/if}

  <fp-divider />

  <fp-stack gap="s">
    <fp-select
      label={t('settings.cdn.label')}
      value={cdn}
      choices={cdnChoices}
      onchange={changeCdn}
    />
    <fp-text tone="muted" size="s">{t('settings.cdn.hint')}</fp-text>
  </fp-stack>

  <fp-divider />

  <fp-text tone="muted" size="s">{t('settings.about')}</fp-text>
</fp-stack>
