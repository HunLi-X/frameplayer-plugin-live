// 用 kit 的假装播放器跑插件：不联网，接口用本测试假装。
// 运行：bun test

import { expect, test } from 'bun:test';
import { startPlugin } from '@frameplayer/plugin/test';
import { md5 } from '../src/lib/md5';
import { signStreamUrl } from '../src/lib/huya';

const ROOM = '485503';

function huyaRoomHtml(): string {
  const stream = {
    data: [
      {
        gameLiveInfo: {
          roomName: '测试直播',
          nick: '测试主播',
          screenshot: 'https://huyaimg.msstatic.com/cover.jpg',
          gameFullName: '测试分区',
          introduction: '测试简介',
          attendeeCount: 123,
        },
        gameStreamInfoList: [
          {
            sCdnType: 'AL',
            sStreamName: 'stream-name-imgplus',
            sFlvUrl: 'https://al.flv.huya.com/src',
            sFlvUrlSuffix: 'flv',
            sFlvAntiCode:
              'wsSecret=abc&wsTime=6b3734c4&fm=RFdxOEJjSjNoNkRKdDZUWV8kMF8kMV8kMl8kMw%3D%3D&ctype=huya_live&fs=bgct',
            sHlsUrl: 'https://al.hls.huya.com/src',
            sHlsUrlSuffix: 'm3u8',
            sHlsAntiCode: 'wsSecret=abc&wsTime=6b3734c4&fm=RFdxOEJjSjNoNkRKdDZUWV8kMF8kMV8kMl8kMw%3D%3D&ctype=huya_live&fs=bgct',
          },
        ],
      },
    ],
    vMultiStreamInfo: [
      { sDisplayName: '4K HDR', iBitRate: 20100, iCodecType: 1, iCompatibleFlag: 24576, iHEVCBitRate: 20100 },
      { sDisplayName: '2K HDR', iBitRate: 14100, iCodecType: 1, iCompatibleFlag: 24576, iHEVCBitRate: 14100 },
      { sDisplayName: '4K', iBitRate: 20000, iCodecType: 1, iCompatibleFlag: 0, iHEVCBitRate: 20000 },
      { sDisplayName: '蓝光', iBitRate: 0 },
      { sDisplayName: '蓝光30M', iBitRate: 0 },
      { sDisplayName: '超清', iBitRate: 2000 },
      { sDisplayName: '流畅', iBitRate: 500 },
    ],
  };
  return `<html><script>var hyPlayerConfig = { html5: 1, stream: ${JSON.stringify(stream)} };</script></html>`;
}

const service = async (input: string | Request) => {
  const url = typeof input === 'string' ? input : input.url;
  const u = new URL(url);
  const { host, pathname, searchParams } = u;

  if (host === 'www.huya.com') {
    if (pathname === '/cache.php' && searchParams.get('do') === 'getLiveListByPage') {
      return Response.json({
        data: {
          datas: [
            {
              profileRoom: ROOM,
              roomName: '测试直播',
              nick: '测试主播',
              screenshot: 'https://huyaimg.msstatic.com/cover.jpg',
              gameFullName: '测试分区',
              gameActivityCount: 100,
            },
          ],
        },
      });
    }
    if (pathname === `/${ROOM}`) {
      return new Response(huyaRoomHtml(), { headers: { 'content-type': 'text/html' } });
    }
  }

  if (host === 'api.live.bilibili.com') {
    if (pathname === '/room/v1/Room/room_init') {
      return Response.json({ code: 0, data: { room_id: 55, uid: 3, live_status: 1 } });
    }
    if (pathname === '/room/v1/Room/get_info') {
      return Response.json({
        code: 0,
        data: { title: 'B站测试', live_status: 1, cover: 'https://i0.hdslb.com/c.jpg', parent_area_name: '网游', area_name: '测试' },
      });
    }
    if (pathname === '/live_user/v1/Master/info') {
      return Response.json({ code: 0, data: { info: { uname: 'B站主播' } } });
    }
    if (pathname.includes('getRoomPlayInfo')) {
      return Response.json({
        code: 0,
        data: {
          playurl_info: {
            playurl: {
              qn_desc: [
                { qn: 250, desc: '全高清' },
                { qn: 150, desc: '高清' },
                { qn: 80, desc: '流畅' },
              ],
              stream: [
                {
                  protocol_name: 'http_hls',
                  format: [
                    {
                      format_name: 'ts',
                      codec: [
                        {
                          codec_name: 'avc',
                          accept_qn: [250, 150, 80],
                          base_url: '/live_55.m3u8',
                          host: 'cn-test.bilivideo.com',
                          extra: '?expires=1&sign=x',
                          current_qn: 250,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      });
    }
  }

  return new Response('not found', { status: 404 });
};

test('虎牙：热门列表 → 详情页 → 选清晰度 → 观看', async () => {
  const run = await startPlugin({ fetch: service });
  try {
    const page = await run.mount();
    await run.until(() => page.query('card'));
    expect(page.all('card').length).toBeGreaterThan(0);

    await page.press('card', '测试直播');
    await run.until(() => page.query('fp-select'));
    await page.choose('fp-select', '2000'); // 选“超清”
    await page.press('button', run.strings['live.watch']);

    await run.until(() => run.opened.length > 0);
    const film = run.opened[0];
    expect(film.key).toBe(ROOM);
    expect(film.source).toBe('huya');
    expect(film.url).toContain('al.flv.huya.com');
    expect(film.url).toContain('ratio=2000');
    expect(film.url).toContain('wsSecret=');
    expect(film.url).toContain('&u=');
    expect(film.url).not.toContain('&uid=');
    expect(film.startAt).toBe(0);
    expect(film.headers?.referer).toContain('huya.com');
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('历史回放：open 用 source+key 重新解析新地址', async () => {
  const run = await startPlugin({ fetch: service });
  try {
    const film = await run.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('wsSecret=');
      expect((film as any).url).toContain('al.flv.huya.com');
    }
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('B站：详情页清晰度来自 qn_desc，观看拿到 HLS 地址', async () => {
  const run = await startPlugin({ fetch: service });
  try {
    const film = await run.open({ key: '55', source: 'bili' });
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('cn-test.bilivideo.com/live_55.m3u8');
      expect((film as any).url).toContain('expires=1');
    }
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('搜索：输入房间号找到并播放', async () => {
  const run = await startPlugin({ fetch: service });
  try {
    const page = await run.mount({ kind: 'search', query: ROOM });
    await run.until(() => page.query('card'));
    await page.press('card', '测试直播');
    await run.until(() => run.opened.length > 0);
    expect(run.opened[0].source).toBe('huya');
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('设置：保存 B站 Cookie 到钥匙串（假装）', async () => {
  const run = await startPlugin({ fetch: service, withhold: [] });
  try {
    const page = await run.mount({ kind: 'settings' });
    await page.type('input', 'TEST-SESSDATA');
    await page.press('button', run.strings['settings.sess.save']);
    await run.until(() => run.secrets['bili-sessdata'] === 'TEST-SESSDATA');
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('真30M：iBitRate=0 的蓝光30M 档修正为 ratio=30000 并强制 H.264 直连', async () => {
  const run = await startPlugin({ fetch: service, storage: { 'q.huya.485503': '30000' } });
  try {
    const film = await run.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('ratio=30000');
      expect((film as any).url).toContain('codec=264');
    }
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('HDR 档位：4K HDR / 2K HDR 自动携带 codec=265（普通 4K 不强加 codec）', async () => {
  const run4kHdr = await startPlugin({ fetch: service, storage: { 'q.huya.485503': '20100' } });
  try {
    const film = await run4kHdr.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('ratio=20100');
      expect((film as any).url).toContain('codec=265');
    }
    expect(run4kHdr.errors).toEqual([]);
  } finally {
    await run4kHdr.stop();
  }

  const run2kHdr = await startPlugin({ fetch: service, storage: { 'q.huya.485503': '14100' } });
  try {
    const film = await run2kHdr.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('ratio=14100');
      expect((film as any).url).toContain('codec=265');
    }
    expect(run2kHdr.errors).toEqual([]);
  } finally {
    await run2kHdr.stop();
  }

  const run4kSdr = await startPlugin({ fetch: service, storage: { 'q.huya.485503': '20000' } });
  try {
    const film = await run4kSdr.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toContain('ratio=20000');
      expect((film as any).url).not.toContain('codec=');
    }
    expect(run4kSdr.errors).toEqual([]);
  } finally {
    await run4kSdr.stop();
  }
});

test('HLS 备胎：格式记忆为 hls 时返回不带 ratio 的 m3u8 地址', async () => {
  const run = await startPlugin({ fetch: service, storage: { 'fmt.huya.485503': 'hls' } });
  try {
    const film = await run.open({ key: ROOM, source: 'huya' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      const url = new URL((film as any).url);
      expect((film as any).url).toContain('.m3u8?');
      expect((film as any).url).not.toContain('ratio=');
      expect(url.searchParams.get('u')).toBeTruthy();
      expect(url.searchParams.get('uid')).toBeNull();
    }
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});

test('虎牙签名：wsSecret 对裸 sStreamName + u 哈希，避免 7 秒 GOP 缓存后提前 EOF', () => {
  const anti =
    'wsSecret=abc&wsTime=60000000&fm=RFdxOEJjSjNoNkRKdDZUWV8kMF8kMV8kMl8kMw%3D%3D&ctype=huya_live&fs=bgct';
  const streamName = 'stream-name-imgplus';
  const signed = new URL(signStreamUrl(`https://hs.flv.huya.com/src/${streamName}.flv`, streamName, anti, 0));
  const p = signed.searchParams;
  const u = p.get('u')!;
  const seqid = p.get('seqid')!;
  const wsTime = p.get('wsTime')!;
  const ctype = p.get('ctype')!;
  const t = p.get('t')!;

  expect(u).toBeTruthy();
  expect(p.get('uid')).toBeNull();
  expect(Number(u)).toBeGreaterThan(0);
  // seqid - u 应等于当前毫秒时间戳
  expect(Math.abs(Number(seqid) - Number(u) - Date.now())).toBeLessThan(10_000);
  // 过期的 wsTime 应自动续期到至少未来 5 小时以上
  expect(Number.parseInt(wsTime, 16) - Math.floor(Date.now() / 1000)).toBeGreaterThan(5 * 3600);
  // wsSecret 校验（不含 .flv 扩展名）
  const expectedHash = md5(`${seqid}|${ctype}|${t}`);
  const expectedSecret = md5(`DWq8BcJ3h6DJt6TY_${u}_${streamName}_${expectedHash}_${wsTime}`);
  expect(p.get('wsSecret')).toBe(expectedSecret);
});

test('B站真实结构：g_qn_desc + url_info 优先取低延迟 FLV 实时流', async () => {
  const realBiliService = async (input: string | Request) => {
    const url = typeof input === 'string' ? input : input.url;
    const u = new URL(url);
    if (u.host === 'api.live.bilibili.com' && u.pathname.includes('getRoomPlayInfo')) {
      return Response.json({
        code: 0,
        data: {
          playurl_info: {
            playurl: {
              g_qn_desc: [
                { qn: 10000, desc: '原画' },
                { qn: 250, desc: '超清' },
                { qn: 150, desc: '高清' },
              ],
              stream: [
                {
                  protocol_name: 'http_stream',
                  format: [
                    {
                      format_name: 'flv',
                      codec: [
                        {
                          codec_name: 'avc',
                          current_qn: 150,
                          accept_qn: [10000, 250, 150],
                          base_url: '/live_55.flv?',
                          url_info: [{ host: 'https://cn-test.bilivideo.com', extra: 'expires=1&sign=flv' }],
                        },
                        {
                          codec_name: 'hevc',
                          current_qn: 250,
                          accept_qn: [10000, 250],
                          base_url: '/live_55_hevc.flv?',
                          url_info: [{ host: 'https://cn-test.bilivideo.com', extra: 'expires=1&sign=hevc' }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      });
    }
    return service(input);
  };
  const run = await startPlugin({ fetch: realBiliService });
  try {
    const film = await run.open({ key: '55', source: 'bili' });
    expect(film).toBeTruthy();
    if ('url' in (film as object)) {
      expect((film as any).url).toBe('https://cn-test.bilivideo.com/live_55_hevc.flv?expires=1&sign=hevc');
      expect((film as any).startAt).toBe(0);
    }
    expect(run.errors).toEqual([]);
  } finally {
    await run.stop();
  }
});
