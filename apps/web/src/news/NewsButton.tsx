import { useEffect, useMemo, useState } from 'react';
import { feedbackUrl, markNewsSeen, newsFor, seenNews, type NewsItem } from './news';

const TAG_TEXT: Record<NewsItem['tag'], string> = { new: '新機能', change: '変更', bug: '不具合', info: 'お知らせ' };

/**
 * タイトル左上の、お知らせのボタン（ベルの形）。まだ見ていないお知らせがあれば点を出す。
 * 押すとお知らせの一覧をポップアップで出し、開いたら全部を見たことにする。
 */
export function NewsButton({ online }: { online: boolean }) {
  const items = useMemo(() => newsFor(online), [online]);
  const [seen, setSeen] = useState(seenNews);
  const [open, setOpen] = useState(false);
  const unread = items.filter((n) => !seen.has(n.id));

  const show = () => {
    setOpen(true);
    markNewsSeen(items);
  };
  const close = () => {
    setOpen(false);
    setSeen(seenNews());
  };

  return (
    <>
      <button
        className="news-btn"
        onClick={show}
        aria-label={unread.length > 0 ? `お知らせ（新着${unread.length}件）` : 'お知らせ'}
        title="お知らせ"
      >
        <BellIcon />
        {unread.length > 0 && <span className="news-dot" aria-hidden="true" />}
      </button>
      {open && <NewsDialog items={items} unread={new Set(unread.map((n) => n.id))} onClose={close} />}
    </>
  );
}

function NewsDialog({ items, unread, onClose }: { items: readonly NewsItem[]; unread: ReadonlySet<string>; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="pause-overlay news-overlay" role="dialog" aria-modal="true" aria-label="お知らせ" onClick={onClose}>
      <div className="pause-card news-card" onClick={(e) => e.stopPropagation()}>
        <div className="pause-title">お知らせ</div>
        <ul className="news-list">
          {items.length === 0 && <li className="hint">お知らせはありません</li>}
          {items.map((n) => (
            <li key={n.id} className="news-item">
              <div className="news-meta">
                <span className={`news-tag tag-${n.tag}`}>{TAG_TEXT[n.tag]}</span>
                <time dateTime={n.date}>{n.date.replace(/-/g, '/')}</time>
                {unread.has(n.id) && <span className="news-new">NEW</span>}
              </div>
              <h2 className="news-title">{n.title}</h2>
              {n.body.map((p, i) => (
                <p key={i} className="news-body">
                  {p}
                </p>
              ))}
            </li>
          ))}
        </ul>
        <FeedbackLink />
        <button className="primary" onClick={onClose} autoFocus>
          とじる
        </button>
      </div>
    </div>
  );
}

/** 改善依頼・フィードバックを送る Google フォームへのリンク（別のタブで開く。URL を決めるまでは出さない） */
function FeedbackLink() {
  const url = feedbackUrl();
  if (!url) return null;
  return (
    <div className="feedback">
      <a className="feedback-link" href={url} target="_blank" rel="noopener noreferrer">
        ✉ 改善依頼・フィードバックを送る
      </a>
      <p className="hint">Google フォームが別のタブで開きます。不具合・遊びにくい所・ほしい機能など、なんでも送ってください。</p>
    </div>
  );
}

/** ベルの形（絵文字だと端末によって見た目が変わるので線で描く） */
function BellIcon() {
  return (
    <svg className="news-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}
