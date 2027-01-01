// 探针：虎牙移动端 HLS 取流验证。
// 1) mp.huya.com/cache.php 移动端接口拿 hls.multiLine（预签名 m3u8）
// 2) 原样请求（跟随/不跟随重定向各测一次）
// 3) 用 WAP 分支（t=103）重算签名再请求
// 4) 带 ratio 换档测试
// 用法：bun scripts/hls-probe.ts [房间号]

import { md5 } from '../src/lib/md5';

const UA_M =
  'Mozilla/5.0 (Linux; Android 5.0; SM-G900P Build/LRX21T) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/75.0.3770.100 Mobile Safari/537.36';

interface Anti {
  base: string;
  name: string;
  fm: string;
  wsTime: string;
  ctype: string;
  fs: string;
  ratio: string;
}

function parseAnti(raw: string): Anti | null {
  try {
    const u = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    const p = u.searchParams;
    const name = u.pathname.split('/').pop() ?? '';
    return {
      base: `${u.protocol}//${u.host}${u.pathname.slice(0, u.pathname.length - name.length - 1)}`,
      name: name.replace(/\.(m3u8|flv)$/, ''),
      fm: p.get('fm') ?? '',
      wsTime: p.get('wsTime') ?? '',
      ctype: p.get('ctype') ?? '',
      fs: p.get('fs') ?? '',
      ratio: p.get('ratio') ?? '',
    };
  } catch {
    return null;
  }
}

/** WAP 分支签名（t=103，参考 real-url / BiliPai 的实现） */
function signWap(a: Anti, ratio?: string): string {
  const prefix = atob(a.fm).split('_')[0];
  const uid = 1460000000000 + Math.floor(Math.random() * 200000000000);
  const seqid = String(uid) + String(Date.now() * 10); // real-url: 随机大数 + 时间串
  const hash = md5(`${seqid}|${a.ctype}|103`);
  const wsSecret = md5(`${prefix}_${uid}_${a.name}_${hash}_${a.wsTime}`);
  const q = new URLSearchParams({
    wsSecret,
    wsTime: a.wsTime,
    seqid,
    ctype: a.ctype,
    ver: '1',
    fs: a.fs,
    fm: a.fm,
    t: '103',
    u: String(uid),
  });
  const r = ratio ?? a.ratio;
  if (r) q.set('ratio', r);
  return `${a.base}/${a.name}.m3u8?${q.toString()}`;
}

async function probe(url: string, label: string, follow: boolean) {
  const headers = { 'user-agent': UA_M, referer: 'https://www.huya.com/' };
  try {
    const r = await fetch(url, { headers, redirect: follow ? 'follow' : 'manual' });
    const loc = r.status >= 300 && r.status < 400 ? r.headers.get('location') ?? '' : '';
    let head = '';
    if (r.ok) {
      const t = await r.text();
      head = t.slice(0, 80).replace(/\s+/g, ' ');
    } else if (r.body) {
      await r.body.cancel();
    }
    console.log(`${label} -> HTTP ${r.status}${loc ? ` 重定向→ ${new URL(loc, url).host}` : ''} ${head}`);
  } catch (e) {
    console.log(`${label} -> ERR ${(e as Error).message}`);
  }
}

const room = process.argv[2] ?? '485503';
const res = await fetch(
  `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(room)}&showSecret=1`,
  { headers: { 'user-agent': UA_M } },
);
const j: any = await res.json();
console.log('cache.php code:', j?.code, j?.msg ?? j?.message);
const stream = j?.data?.stream;
console.log('stream keys:', Object.keys(stream ?? {}));
const hlsLines: any[] = stream?.hls?.multiLine ?? [];
console.log('hls lines:', hlsLines.length);
const first = hlsLines[0];
const rawUrl: string | undefined = typeof first === 'string' ? first : first?.url;
if (!rawUrl) {
  console.log('没有 hls multiLine，原始 stream 片段:', JSON.stringify(stream).slice(0, 400));
  process.exit(0);
}
console.log('原始 m3u8:', rawUrl.slice(0, 130));
const a = parseAnti(rawUrl);
if (!a) {
  console.log('URL 解析失败');
  process.exit(0);
}
console.log(`anti: fm=${a.fm.slice(0, 20)}… wsTime=${a.wsTime} ctype=${a.ctype} ratio=${a.ratio}`);

await probe(`https:${rawUrl.startsWith('//') ? rawUrl : '//' + rawUrl}`.replace('https://https://', 'https://'), '原样(跟随重定向) ', true);
await probe(`https:${rawUrl.startsWith('//') ? rawUrl : '//' + rawUrl}`.replace('https://https://', 'https://'), '原样(不跟随)     ', false);
await probe(signWap(a), 'WAP重签(原ratio)   ', false);
await probe(signWap(a, '0'), 'WAP重签 ratio=0    ', false);
await probe(signWap(a, '2000'), 'WAP重签 ratio=2000 ', false);
await probe(signWap(a, '30000'), 'WAP重签 ratio=30000', false);
