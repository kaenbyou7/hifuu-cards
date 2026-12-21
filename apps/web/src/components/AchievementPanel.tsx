import { RarityBadge } from '../card-content/RarityBadge.js';
import { ACTIVE_SYSTEM_LOOKUP, getRaritySpec, type AchievementProgressDTO } from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eHeading } from '@m3e/react/heading';
import { t } from '../i18n/index.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';

export function AchievementPanel({ achievements }: { achievements: readonly AchievementProgressDTO[] }) {
  return (
    <M3eCard variant="filled" className="app-panel">
      <div slot="content" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('market.achievements')}
            </M3eHeading>
            <p className="font-display m3-body-medium mt-1" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              {t('market.achievementProgress', {
                unlocked: achievements.filter((a) => a.unlocked).length,
                total: achievements.length,
              })}
            </p>
          </div>
          <RarityBadge rarity={getRaritySpec(ACTIVE_SYSTEM_LOOKUP.maxTier).code} size="sm" />
        </div>

        <div className="grid grid-cols-1 gap-3 @2xl/content:grid-cols-2">
          {achievements.map((ach) => {
            const ratio = ach.target > 0 ? Math.min(1, ach.progress / ach.target) : 0;
            return (
              <div
                key={ach.id}
                className="achievement-row flex items-start gap-3.5 rounded-2xl p-3.5"
                style={{
                  backgroundColor: ach.unlocked
                    ? 'var(--md-sys-color-secondary-container)'
                    : 'var(--md-sys-color-surface-container-low)',
                  color: ach.unlocked ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface)',
                }}
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: ach.unlocked
                      ? 'var(--md-sys-color-primary)'
                      : 'var(--md-sys-color-surface-container-highest)',
                    color: ach.unlocked ? 'var(--md-sys-color-on-primary)' : 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  <M3Icon name={ach.unlocked ? 'check' : ach.icon} />
                </span>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="m3-title-small-emphasized">{ach.title}</span>
                    <span className="font-display m3-label-medium">
                      {ach.unlocked
                        ? t('market.rewarded')
                        : t('market.achievementGoal', { progress: ach.progress, target: ach.target })}
                    </span>
                  </div>
                  <p className="m3-body-small achievement-description">{ach.description}</p>
                  <div className="space-y-1.5 pt-0.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-current/15">
                      <div
                        className="achievement-fill h-full rounded-full bg-[var(--md-sys-color-primary)]"
                        style={{ width: `${Math.round(ratio * 100)}%` }}
                      />
                    </div>
                    <p className="font-display m3-label-small break-words achievement-reward">
                      {t('market.achievementReward', {
                        pack: ach.rewardPackName,
                        count: ach.rewardPackCount,
                        bonus: ach.rewardShards > 0 ? t('rewards.bonusShards', { count: ach.rewardShards }) : '',
                      })}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </M3eCard>
  );
}
