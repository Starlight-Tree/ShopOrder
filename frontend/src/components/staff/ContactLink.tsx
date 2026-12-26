'use client';
import Link from 'next/link';
import { UnreadBadge, useUnreadMessages } from '../../contact/NoticeProvider';

/** 注文のカードの「連絡」（未読の数つき）。調理ボードと配車ボードで同じ */
export function ContactLink({ publicId }: { publicId: string }) {
  return (
    <Link className="st-btn st-btn-secondary" href={`/staff/orders/${encodeURIComponent(publicId)}`} prefetch={false}>
      連絡
      <UnreadBadge count={useUnreadMessages(publicId)} srOnly="sr-only" />
    </Link>
  );
}
