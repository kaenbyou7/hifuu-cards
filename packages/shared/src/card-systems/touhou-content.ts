import { MediaFilenameSchema } from '../media.js';
import { visibleText as text, z } from '../validation.js';

export const TOUHOU_SYSTEM_ID = 'touhou-chronicle-v1';

export const TOUHOU_COMMENTARY_STYLES = ['hifuu', 'akyuu', 'omikuji', 'zun'] as const;
export type TouhouCommentaryStyle = (typeof TOUHOU_COMMENTARY_STYLES)[number];

const archiveDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const line = z.strictObject({
  sender: text,
  text,
  time: z.union([z.iso.time(), archiveDate]).optional(),
  isHighlight: z.boolean().optional(),
});
const owner = z.strictObject({ uin: z.string().min(1), name: text });
const sourceImage = { avatarPath: MediaFilenameSchema.optional() };
const displayImage = { avatarUrl: z.string().startsWith('/avatars/').nullable() };

const commentaries = z
  .strictObject({
    hifuu: text.optional(),
    akyuu: text.optional(),
    omikuji: text.optional(),
    omikujiFortune: text.optional(),
    zun: text.optional(),
  })
  .superRefine((voices, ctx) => {
    if (!TOUHOU_COMMENTARY_STYLES.some((style) => voices[style])) {
      ctx.addIssue({ code: 'custom', message: '请填写至少一条评注' });
    }
    if (voices.omikujiFortune && !voices.omikuji) {
      ctx.addIssue({ code: 'custom', path: ['omikujiFortune'], message: '签头需要对应的签文' });
    }
  });

// Owned prints take short lines from this record. Only a detail read
// carries the full archive, including the conversation and commentaries.
const fields = {
  featuredCommentaryStyle: z.enum(TOUHOU_COMMENTARY_STYLES).optional(),
  commentaries: commentaries.optional(),
  nickHistory: z.array(text).optional(),
  quoteText: text.optional(),
  speakerAliasAtTime: text.optional(),
  occurredAt: archiveDate.optional(),
  zunTitle: text.optional(),
  species: text.optional(),
  ability: text.optional(),
  guinnessStat: text.optional(),
  dangerLevel: text.optional(),
  humanFriendship: text.optional(),
  location: text.optional(),
  spellCardCount: z.number().int().min(0).optional(),
  profileBio: text.optional(),
  spellPrefix: text.optional(),
  spellName: text.optional(),
  isLastWord: z.boolean().optional(),
  chantCount: z.number().int().min(0).optional(),
  originAuthor: text.optional(),
  spellBonus: text.optional(),
  spellHistory: text.optional(),
  easterEgg: z.strictObject({ title: text.optional(), referenceWork: text.optional(), note: text }).optional(),
  themeBgm: z.strictObject({ title: text, subtitle: text.optional(), note: text.optional() }).optional(),
  incidentChronicle: text.optional(),
  records: z.array(z.strictObject({ label: text, value: text })).optional(),
  relatedCardIds: z.array(z.string().min(1)).optional(),
  relatedSpellNames: z.array(text).optional(),
};

export const touhouArchiveSchema = z
  .strictObject({
    ...fields,
    ownerAliases: z.array(owner.extend(sourceImage)).optional(),
    dialogue: z.array(line.extend(sourceImage)).optional(),
  })
  .superRefine(({ featuredCommentaryStyle, commentaries: voices }, ctx) => {
    if (featuredCommentaryStyle && !voices?.[featuredCommentaryStyle]) {
      ctx.addIssue({ code: 'custom', path: ['featuredCommentaryStyle'], message: '精选评注缺少对应正文' });
    }
  });

export const touhouArchiveResponse = z.strictObject({
  ...fields,
  owners: z.array(owner.extend(displayImage)).nonempty(),
  dialogue: z.array(line.extend(displayImage)).optional(),
});
export type TouhouArchive = z.infer<typeof touhouArchiveResponse>;
export type TouhouDialogueLine = NonNullable<TouhouArchive['dialogue']>[number];
