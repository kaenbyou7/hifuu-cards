import { SizeTransition } from '../components/SizeTransition.js';
import { HIFUU_SEAL_GLYPH, HIFUU_WORDMARK } from '../assets/brand.js';
import { showEnglishBrand, t } from '../i18n/index.js';
import {
  LOGIN_PIN_LENGTH,
  MAX_GROUP_PASSCODE_LENGTH,
  MAX_NICKNAME_LENGTH,
  PinLoginSchema,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eFormField } from '@m3e/react/form-field';
import { M3eHeading } from '@m3e/react/heading';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eShape } from '@m3e/react/shape';
import { M3eTooltip } from '@m3e/react/tooltip';
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { LanguageMenu, languageAction } from '../components/LanguageMenu.js';
import { ActionLabel, ExpressiveButton, M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { api, ApiError } from '../lib/api.js';
import { useTheme } from '../lib/theme-context.js';

const STORAGE_GROUP_KEY = 'hifuu_group_key';
const STORAGE_LAST_NICKNAME = 'hifuu_last_nickname';

// Run before the initial session check, even when a player is signed in.
// A second invitation can be a same-document fragment navigation.
export function useInvitation() {
  const [key, setKey] = useState('');
  useLayoutEffect(() => {
    const takeInvitation = () => {
      const url = new URL(location.href);
      const fragment = new URLSearchParams(url.hash.slice(1));
      if (!fragment.has('key') && !url.searchParams.has('key')) return;
      // Only fragments supply a key. Scrub misplaced query keys as well.
      const invitation = fragment.get('key')?.trim();
      if (fragment.has('key')) {
        fragment.delete('key');
        url.hash = fragment.toString();
      }
      url.searchParams.delete('key');
      history.replaceState(history.state, '', url);
      if (invitation && invitation.length <= MAX_GROUP_PASSCODE_LENGTH) setKey(invitation);
    };
    takeInvitation();
    window.addEventListener('hashchange', takeInvitation);
    return () => window.removeEventListener('hashchange', takeInvitation);
  }, []);
  return key ? { key, clear: () => setKey('') } : null;
}

interface LoginPageProps {
  invitation: ReturnType<typeof useInvitation>;
  passcodeRequired: boolean;
  onPasscodeChange: () => void;
  onLoggedIn: (user: UserSummaryDTO, greeting: string) => void;
}

export function LoginPage({ invitation, passcodeRequired, onPasscodeChange, onLoggedIn }: LoginPageProps) {
  const { theme, paletteName, toggleTheme, cyclePalette } = useTheme();
  const [nickname, setNickname] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_LAST_NICKNAME) ?? '';
    } catch {
      return '';
    }
  });
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [typedPasscode, setTypedPasscode] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_GROUP_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const groupPasscode = invitation?.key ?? typedPasscode;
  const [error, setError] = useState<string | null>(null);
  const [nicknameToCreate, setNicknameToCreate] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const nicknameInputRef = useRef<HTMLInputElement>(null);
  const creationPromptRef = useRef<HTMLFieldSetElement>(null);

  const trimmedNickname = nickname.trim();
  const confirmingCreation = nicknameToCreate === trimmedNickname;
  useLayoutEffect(() => {
    if (confirmingCreation) creationPromptRef.current?.focus();
  }, [confirmingCreation]);
  const canSubmit =
    !submitting &&
    trimmedNickname.length >= 1 &&
    trimmedNickname.length <= MAX_NICKNAME_LENGTH &&
    pin.length === LOGIN_PIN_LENGTH &&
    (!passcodeRequired || groupPasscode.trim().length >= 1);

  const submitLogin = async (allowCreate: boolean) => {
    if (!canSubmit || submitLockRef.current || allowCreate !== confirmingCreation) return;
    submitLockRef.current = true;
    setError(null);
    setSubmitting(true);
    try {
      if (!PinLoginSchema.shape.nickname.safeParse(trimmedNickname).success) {
        setError(t('auth.invalidNickname'));
        nicknameInputRef.current?.focus();
        return;
      }
      const res = await api.login({
        nickname: trimmedNickname,
        pin,
        groupPasscode: passcodeRequired ? groupPasscode.trim() : undefined,
        allowCreate,
      });
      try {
        window.localStorage.setItem(STORAGE_LAST_NICKNAME, trimmedNickname);
        if (passcodeRequired) {
          window.localStorage.setItem(STORAGE_GROUP_KEY, groupPasscode.trim());
        }
      } catch {
        // ignore
      }
      invitation?.clear();
      const greeting = !res.isNewUser
        ? t('auth.welcomeBack', { name: res.user.displayName })
        : Object.values(res.user.packs).some((quantity) => quantity > 0)
          ? t('auth.welcomeWithPacks')
          : t('auth.welcomeNew', { name: res.user.displayName });
      onLoggedIn(res.user, greeting);
    } catch (err) {
      if (!allowCreate && err instanceof ApiError && err.code === 'ACCOUNT_NOT_FOUND') {
        setNicknameToCreate(trimmedNickname);
      } else {
        if (!passcodeRequired && err instanceof ApiError && err.code === 'INVALID_GROUP_PASSCODE') onPasscodeChange();
        setError(err instanceof ApiError ? err.message : t('auth.failed'));
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const submitFromInput = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) void submitLogin(false);
  };

  return (
    <div className="app-connection-screen relative flex flex-col items-center justify-center">
      {/* Top-right appearance controls with M3 tooltips & notched safe-area insets */}
      <div className="login-actions absolute z-10 flex items-center gap-2">
        <LanguageMenu id="login-language-menu">
          {(trigger) => (
            <M3eIconButton id="login-language-btn" variant="tonal" aria-label={languageAction.label} {...trigger}>
              <M3Icon name={languageAction.icon} />
            </M3eIconButton>
          )}
        </LanguageMenu>
        <M3eTooltip htmlFor="login-language-btn">{languageAction.label}</M3eTooltip>
        <M3eIconButton
          id="login-palette-btn"
          variant="tonal"
          aria-label={t('theme.colorAria', { color: paletteName })}
          onClick={cyclePalette}
        >
          <M3Icon name="palette" />
        </M3eIconButton>
        <M3eTooltip htmlFor="login-palette-btn">{t('theme.currentColor', { color: paletteName })}</M3eTooltip>

        <M3eIconButton
          id="login-theme-btn"
          variant="tonal"
          aria-label={theme === 'dark' ? t('theme.light') : t('theme.dark')}
          onClick={toggleTheme}
        >
          <M3Icon name={theme === 'dark' ? 'light_mode' : 'dark_mode'} />
        </M3eIconButton>
        <M3eTooltip htmlFor="login-theme-btn">{theme === 'dark' ? t('theme.light') : t('theme.dark')}</M3eTooltip>
      </div>

      <main className="login-panel w-full max-w-md">
        <M3eCard variant="filled" className="app-panel w-full">
          <SizeTransition slot="content" className="space-y-5">
            {/* Brand Identity Header */}
            <div className="flex items-center gap-3.5">
              <M3eShape
                name="12-sided-cookie"
                style={
                  {
                    flexShrink: 0,
                    '--m3e-shape-size': '52px',
                    '--m3e-shape-container-color': 'var(--md-sys-color-primary-container)',
                  } as CSSProperties
                }
              >
                <span
                  className="font-display flex h-full w-full items-center justify-center text-xl font-bold"
                  style={{ color: 'var(--md-sys-color-on-primary-container)' }}
                >
                  {HIFUU_SEAL_GLYPH}
                </span>
              </M3eShape>
              <div className="min-w-0">
                {showEnglishBrand && (
                  <p
                    className="font-display m3-label-medium-emphasized truncate tracking-wider"
                    style={{ color: 'var(--md-sys-color-primary)' }}
                  >
                    {HIFUU_WORDMARK}
                  </p>
                )}
                <M3eHeading variant="headline" size="small" emphasized level={1}>
                  {t('brand.name')}
                </M3eHeading>
              </div>
            </div>

            <p className="m3-body-medium" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              <span className="block mb-1">{t('auth.intro')}</span>
              {t('auth.instructions', { digits: LOGIN_PIN_LENGTH })}
            </p>

            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void submitLogin(false);
              }}
            >
              {passcodeRequired && (
                <M3eFormField variant="outlined" hideSubscript="never" style={{ width: '100%' }}>
                  <label slot="label" htmlFor="login-group-passcode">
                    {t('auth.passcode')}
                  </label>
                  <M3Icon slot="prefix" name="vpn_key" />
                  <input
                    id="login-group-passcode"
                    type="text"
                    autoComplete="off"
                    onKeyDown={submitFromInput}
                    maxLength={MAX_GROUP_PASSCODE_LENGTH}
                    readOnly={submitting}
                    value={groupPasscode}
                    onChange={(e) => {
                      invitation?.clear();
                      setTypedPasscode(e.target.value);
                      if (error) setError(null);
                    }}
                  />
                  <span slot="hint">{t(invitation ? 'auth.prefilledPasscode' : 'auth.passcodePlaceholder')}</span>
                </M3eFormField>
              )}

              <div className="space-y-2">
                <M3eFormField variant="outlined" hideSubscript="always" style={{ width: '100%' }}>
                  <label slot="label" htmlFor="login-nickname">
                    {t('auth.nickname')}
                  </label>
                  <M3Icon slot="prefix" name="person" />
                  <input
                    id="login-nickname"
                    ref={nicknameInputRef}
                    type="text"
                    autoComplete="username"
                    maxLength={MAX_NICKNAME_LENGTH}
                    onKeyDown={submitFromInput}
                    readOnly={submitting}
                    value={nickname}
                    onChange={(e) => {
                      setNickname(e.target.value);
                      setNicknameToCreate(null);
                      if (error) setError(null);
                    }}
                    placeholder={t('auth.nicknamePlaceholder', { limit: MAX_NICKNAME_LENGTH })}
                  />
                </M3eFormField>
              </div>

              <M3eFormField variant="outlined" hideSubscript="always" style={{ width: '100%' }}>
                <label slot="label" htmlFor="login-pin">
                  {t('auth.pin', { digits: LOGIN_PIN_LENGTH })}
                </label>
                <M3Icon slot="prefix" name="lock" />
                <input
                  id="login-pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={confirmingCreation ? 'new-password' : 'current-password'}
                  onKeyDown={submitFromInput}
                  readOnly={submitting}
                  value={pin}
                  onChange={(e) => {
                    const ascii = e.target.value.replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10));
                    setPin(ascii.replace(/\D/g, '').slice(0, LOGIN_PIN_LENGTH));
                    if (error) setError(null);
                  }}
                  placeholder={t('auth.pinPlaceholder', { digits: LOGIN_PIN_LENGTH })}
                  className="font-display tracking-[0.35em] font-bold"
                />
                <M3eIconButton
                  id="login-toggle-pin-btn"
                  slot="suffix"
                  size="small"
                  variant="standard"
                  aria-label={showPin ? t('auth.hidePin') : t('auth.showPin')}
                  onClick={() => setShowPin((v) => !v)}
                >
                  <M3Icon name={showPin ? 'visibility_off' : 'visibility'} />
                </M3eIconButton>
              </M3eFormField>
              <M3eTooltip htmlFor="login-toggle-pin-btn">{showPin ? t('auth.hidePin') : t('auth.showPin')}</M3eTooltip>

              {error && (
                <div
                  role="alert"
                  className="m3-body-small flex items-start gap-2 rounded-2xl px-3.5 py-3"
                  style={{
                    backgroundColor: 'var(--md-sys-color-error-container)',
                    color: 'var(--md-sys-color-on-error-container)',
                  }}
                >
                  <M3Icon
                    name="error"
                    className="mt-0.5 shrink-0"
                    style={{ '--m3e-icon-size': '18px' } as CSSProperties}
                  />
                  <span>{error}</span>
                </div>
              )}

              {confirmingCreation ? (
                <fieldset ref={creationPromptRef} tabIndex={-1} className="min-w-0 space-y-2">
                  <legend className="m3-body-small block max-w-full break-words">
                    {t('auth.confirmAccount', { nickname: trimmedNickname, digits: LOGIN_PIN_LENGTH })}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    <ExpressiveButton
                      id="login-create-btn"
                      size="medium"
                      iconName="person_add"
                      disabled={!canSubmit}
                      onClick={() => void submitLogin(true)}
                    >
                      <ActionLabel active={submitting} activeLabel={t('auth.creating')} label={t('auth.create')} />
                    </ExpressiveButton>
                    <ExpressiveButton
                      variant="text"
                      size="medium"
                      disabled={submitting}
                      onClick={() => {
                        setNicknameToCreate(null);
                        setError(null);
                        nicknameInputRef.current?.focus();
                      }}
                    >
                      {t('auth.editNickname')}
                    </ExpressiveButton>
                  </div>
                </fieldset>
              ) : (
                <ExpressiveButton
                  id="login-submit-btn"
                  size="medium"
                  iconName="login"
                  disabled={!canSubmit}
                  onClick={() => void submitLogin(false)}
                  style={{ width: '100%' }}
                >
                  <ActionLabel active={submitting} activeLabel={t('auth.signingIn')} label={t('auth.continue')} />
                </ExpressiveButton>
              )}
            </form>
          </SizeTransition>
        </M3eCard>
      </main>
    </div>
  );
}
