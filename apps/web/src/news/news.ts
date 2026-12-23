/**
 * タイトルの「お知らせ」。新しいものを上に足す（id は重ならない文字列。日付＋短い名前）。
 * 画面と一緒に配信するので、書き換えたらデプロイで反映される。
 * online: true のものは、オンライン対戦のあるサイトだけに出す（アカウント・経験値など）。
 */
export interface NewsItem {
  readonly id: string;
  /** 表示する日付（YYYY-MM-DD） */
  readonly date: string;
  readonly title: string;
  /** 段落ごと */
  readonly body: readonly string[];
  /** 種類の札 */
  readonly tag: 'new' | 'change' | 'bug' | 'info';
  readonly online?: true;
}

export const NEWS: readonly NewsItem[] = [
  {
    id: '2026-12-23-title-replay',
    date: '2026-12-23',
    tag: 'change',
    title: 'タイトルで、前回のあなたの対戦が流れます',
    body: [
      '最後まで遊んだ試合を、タイトル画面のいちばん下でリプレイとして流すようになりました（CPU対戦もオンライン対戦も）。まだ遊んでいないときは、今までどおりCPUどうしの対戦です。',
      'タイトルのキャッチコピーも「最適なルートで届けろ。」に変わりました。',
    ],
  },
  {
    id: '2026-12-23-cpu-xp-items',
    date: '2026-12-23',
    tag: 'change',
    title: 'CPU対戦の経験値が毎回もらえます。アイテムは何回でも',
    body: [
      'CPU対戦を最後まで遊ぶと、1日1回ではなく、毎回 +15 EXP もらえるようになりました。自分とCPUだけのオンライン対戦も同じです。',
      '電子署名と VPN の「1日3回まで」をなくしました。しばらくの間、だれでも何回でも選べます。',
    ],
    online: true,
  },
  {
    id: '2026-12-23-resident-cpu',
    date: '2026-12-23',
    tag: 'new',
    title: '募集中の部屋に、CPUが部屋を開くように',
    body: [
      'CPUたちがときどき部屋を開いて、相手を待つようになりました。一覧の「CPU」の札が付いた部屋です。',
      '入ると10秒後に対戦が始まります。その間に、自分の枠をタップしてアイテムを選べます。',
    ],
    online: true,
  },
  {
    id: '2026-12-23-vpn',
    date: '2026-12-23',
    tag: 'new',
    title: '新しいアイテム「VPN」',
    body: [
      'アイテムに「VPN」が加わりました。構築で「VPN」を押してから線をつなぐと、そのターンだけ自分専用の道になります（1試合1回）。',
      'VPN の道はほかの人もウイルスも通れず、検問にも止められません。特急のように駆け抜けましょう。VPN を選ぶと検問は置けません。',
    ],
  },
  {
    id: '2026-12-23-practice-tutorial',
    date: '2026-12-23',
    tag: 'change',
    title: 'チュートリアルが「さわって覚える」形に',
    body: [
      'チュートリアルは、どんなゲームかを2枚で見たあと、本物の盤面で練習する形になりました。時間制限なしで、線をつなぐ・検問を置く・道を描くを1つずつ案内します。',
      'ウイルスや盾などのくわしいルールは、練習中の「？」や「くわしいルールを全部読む」から見られます。',
    ],
  },
  {
    id: '2026-12-23-play-button',
    date: '2026-12-23',
    tag: 'change',
    title: '「対戦する」ひとつで始められます',
    body: [
      'タイトルの「オンライン対戦」と「CPU対戦」を「対戦する」にまとめました。押すとすぐに部屋ができ、ルームコードが出ます。',
      'だれかが入ればオンライン対戦、CPUだけで始めればCPU対戦（一時停止・続きからが使えます）になります。「空き席をCPUで埋める」で、CPUを一度に足せます。',
    ],
    online: true,
  },
  {
    id: '2026-12-23-signature',
    date: '2026-12-23',
    tag: 'new',
    title: '新しいアイテム「電子署名」',
    body: [
      '試合の前に、アイテムを「検問」か「電子署名」のどちらか1つ選べるようになりました。',
      '電子署名を選ぶと、その試合では検問を置けない代わりに、ほかの人の検問を1回だけ素通りできます（素通りしたターンは、道の最後の1歩を進めません）。持っている人は、コマの左下の紫のペン先で全員に見えます。',
      'CPU対戦では何回でも、オンライン対戦では1日3回まで選べます。くわしくはチュートリアルの「電子署名」へ。',
    ],
  },
  {
    id: '2026-12-21-title-rooms',
    date: '2026-12-21',
    tag: 'new',
    title: 'タイトルから募集中の部屋に入れます',
    body: [
      'タイトル画面の「募集中の部屋」に、いま参加できる公開ルームが出ます。「参加」を押すだけで入れます。',
      '部屋がないときは「部屋を作って募集する」で、だれでも入れる部屋を作って待てます。',
    ],
    online: true,
  },
  {
    id: '2026-12-21-cpu-bonus',
    date: '2026-12-21',
    tag: 'new',
    title: 'CPU対戦でも1日1回、経験値がもらえます',
    body: [
      'CPU対戦を最後まで遊ぶと、1日1回 +15 EXP のボーナスがもらえます（順位に関係なく同じです。日付は日本時間で変わります）。',
      'もらった経験値は、結果画面でバーが伸びて見えます。プロフィールでも、前に開いたときから増えた分だけバーが伸びます。',
    ],
    online: true,
  },
  {
    id: '2026-12-20-moods',
    date: '2026-12-20',
    tag: 'new',
    title: 'コマが気分を見せるようになりました',
    body: [
      '実行で、決めた道を最後まで進めたコマは「♪」でご機嫌に。検問やウイルスで途中で止められたコマは、もやもやして不機嫌になります。',
    ],
  },
  {
    id: '2026-12-20-xp-rules',
    date: '2026-12-20',
    tag: 'change',
    online: true,
    title: '経験値のルールを調整しました',
    body: [
      '経験値がもらえるのは、試合中に自分で線を置いたり道を決めたりしたターンが3回以上ある人だけになりました。何もしないまま試合が終わると、経験値は付きません。',
      '1日（日本時間）に経験値が満額もらえるのは10試合までです。11〜20試合目は半分、それより後は付きません（試合数と1位の回数は記録されます）。',
    ],
  },
  {
    id: '2026-12-20-spectate',
    date: '2026-12-20',
    tag: 'new',
    title: 'ゴールした後に観戦できるようになりました',
    body: [
      'ゴールすると「観戦する」か「退出する」を選べます。観戦中は盤面が自分のコマを追いかけないので、左右にスクロールしてほかの人の様子を見られます。',
      'オンライン対戦では、ゴールした後に退出しても順位の経験値は付きます。',
    ],
  },
  {
    id: '2026-12-20-accounts',
    date: '2026-12-20',
    tag: 'new',
    online: true,
    title: 'アカウントとレベルができました',
    body: [
      '右上のボタンからプロフィールを開くと、名前の変更や、レベル・対戦成績の確認ができます。オンライン対戦の順位で経験値がたまり、レベルが上がります。',
      '機種変更やブラウザのデータ削除の前に、プロフィールの「引継ぎコード」を控えておいてください。コードがないとアカウントを戻せません。',
    ],
  },
  {
    id: '2026-12-20-iphone-gap',
    date: '2026-12-20',
    tag: 'bug',
    title: '【調査中】iPhoneで画面の下に余白が出ることがあります',
    body: [
      'タイトル画面を下に引っぱって更新すると、画面が下にずれて余白が出ることがあります。ブラウザの再読み込みボタンを押すと元に戻ります。',
    ],
  },
  {
    id: '2026-12-20-updates',
    date: '2026-12-20',
    tag: 'info',
    online: true,
    title: '更新のときは対戦が中断されます',
    body: [
      'サーバーを更新すると、その時点で遊んでいるオンライン対戦のルームは消えてしまいます。なるべく遊ぶ人の少ない時間に更新します。ごめんなさい。',
    ],
  },
];

/**
 * 改善依頼・フィードバックを送る Google フォームの URL（https://forms.gle/… または https://docs.google.com/forms/…）。
 * 空のあいだは、お知らせ画面に送るボタンを出さない。フォームの URL はだれでも開けるものなので、ここに書いてよい
 */
export const FEEDBACK_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSf-SgUhUrD1IOW9pQRz_mMEoOqQvnMutBnSXv47vjun-FssdQ/viewform';

/** Google フォームの URL だけを受け付ける（書き間違いでほかのサイトへ飛ばさないように） */
export function feedbackUrl(url: string = FEEDBACK_FORM_URL): string | null {
  try {
    const u = new URL(url);
    const ok =
      u.protocol === 'https:' && (u.hostname === 'forms.gle' || (u.hostname === 'docs.google.com' && u.pathname.startsWith('/forms/')));
    return ok ? u.toString() : null;
  } catch {
    return null;
  }
}

const SEEN_KEY = 'delipake.news.v1';

/** このサイトで出すお知らせ */
export function newsFor(online: boolean): readonly NewsItem[] {
  return NEWS.filter((n) => online || !n.online);
}

/** 見たことのあるお知らせの id（端末に保存） */
export function seenNews(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markNewsSeen(items: readonly NewsItem[]): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(items.map((n) => n.id)));
  } catch {
    // 保存できない環境では、毎回「新着」の印が出るだけ
  }
}
