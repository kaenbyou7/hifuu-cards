import { useState } from 'react';
import { GiftHistory, GiftOutbox } from '../gifts/GiftOutbox.js';
import { PackGift } from '../gifts/PackGift.js';
import { RedeemGift } from '../gifts/RedeemGift.js';
import { useGifts } from '../gifts/use-gifts.js';

export function GiftPage() {
  const { giftsQuery, actions } = useGifts();
  const [latestCode, setLatestCode] = useState<string>();
  return (
    <div className="gift-page grid w-full grid-cols-1 items-start gap-6 @2xl/content:grid-cols-2">
      <div className="flex flex-col gap-6">
        <RedeemGift actions={actions} />
        <PackGift actions={actions} gifts={giftsQuery.data} onGenerated={setLatestCode} />
      </div>
      <div className="flex flex-col gap-6">
        <GiftOutbox actions={actions} giftsQuery={giftsQuery} latestCode={latestCode} />
        {giftsQuery.data && <GiftHistory history={giftsQuery.data.history} />}
      </div>
    </div>
  );
}
