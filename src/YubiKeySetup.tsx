// YubiKey for a vault, set up from the settings: find the key, set up a free slot (2 first, else 1)
// (with a recovery code and an optional second key), then confirm with the master password.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { backend, errorCode, type YubikeyDetected } from './backend';
import { Icon } from './Icon';
import { openExternal } from './open';
import { fileName } from './ui';
import { yubikeyError } from './yubikeyError';
import type { Strings } from './i18n';

export interface YubiKeyVault { id: string; name: string; color: string; icon: string; slot?: string; keyfile?: string }

type Step = 'find' | 'code' | 'confirm';

const group = (hex: string) => hex.match(/.{1,4}/g)?.join(' ') ?? hex;

/** One row per open vault in Settings → Security, each with its set-up / remove dialog. */
export function YubiKeySettings({ t, vaults, onChanged }: {
  t: Strings; vaults: YubiKeyVault[];
  onChanged: (vault: YubiKeyVault, slot: string | undefined, keyfile: string | undefined) => void;
}) {
  const [dialog, setDialog] = useState<YubiKeyVault | null>(null);
  return (
    <section className="set-group">
      <span className="label">{t.yubikey}</span>
      <div className="set-card yk-card">
        <p className="set-hint yk-intro">{t.ykIntro}</p>
        {!vaults.length && <p className="set-hint">{t.ykNoVault}</p>}
        {vaults.map(v => (
          <div className="set-row" key={v.id}>
            <span className="vi" style={{ background: `var(${v.color})`, color: 'var(--v-on)' }}><Icon n={v.icon} /></span>
            <div className="set-text">
              <span className="set-label">{v.name}</span>
              <span className="set-hint">{v.slot ? `${t.yubikey} · ${t.yubikeySlot} ${v.slot}` : t.yubikeyOff}</span>
            </div>
            <button className={'btn ' + (v.slot ? 'text' : 'tonal')} onClick={() => setDialog(v)}>
              <Icon n={v.slot ? 'link_off' : 'usb'} />{v.slot ? t.remove : t.ykSetup}
            </button>
          </div>
        ))}
      </div>
      {dialog && <YubiKeySetup t={t} vault={dialog} onClose={() => setDialog(null)}
        onDone={(slot, keyfile) => { onChanged(dialog, slot, keyfile); setDialog(null); }} />}
    </section>
  );
}

/** Add a YubiKey to a vault (vault.slot unset) or take it away (vault.slot set). */
function YubiKeySetup({ t, vault, onClose, onDone }: {
  t: Strings; vault: YubiKeyVault; onClose: () => void; onDone: (slot: string | undefined, keyfile: string | undefined) => void;
}) {
  const removing = !!vault.slot;
  const [step, setStep] = useState<Step>(removing ? 'confirm' : 'find');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<YubikeyDetected | null>(null);
  const [slot, setSlot] = useState('');
  const [code, setCode] = useState('');
  const [ack, setAck] = useState(false);
  const [second, setSecond] = useState('');
  const [help, setHelp] = useState(false);
  const [password, setPassword] = useState('');
  const [keyfile, setKeyfile] = useState(vault.keyfile ?? '');

  const explain = (e: unknown) => {
    const s = String(e);
    if (s.includes('slots_used')) return t.ykSlotUsed;
    const one = s.match(/slot_used_(\d)/);
    if (one) return t.ykSecondSlotUsed.replace('{s}', one[1]);
    if (s.includes('yubikey:firmware')) return t.ykOld;
    if (errorCode(e) === 'wrong_key') return t.wrongKey;
    if (errorCode(e) === 'yubikey') return yubikeyError(t, e);
    return `${t.fileError} (${s})`;
  };
  const work = async (f: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await f(); } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };

  const find = () => work(async () => {
    setFound(null);
    const d = await backend.yubikeyDetect();
    setFound(d);
    setSlot(String(d.slots.find(s => s.hmac)?.slot ?? ''));
  });
  const program = () => work(async () => {
    const r = await backend.yubikeyProgram();
    setCode(r.code);
    setSlot(String(r.slot));
    setStep('code');
  });
  const programSecond = () => work(async () => {
    setSecond('');
    await backend.yubikeyProgram(code, Number(slot));
    const d = await backend.yubikeyDetect();
    setSecond(t.ykSecondDone.replace('{n}', String(d.serial)));
  });
  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password && !keyfile) return;
    work(async () => {
      await backend.vaultSetYubikey(vault.id, password, keyfile || undefined, vault.slot, removing ? undefined : slot);
      setPassword('');
      onDone(removing ? undefined : slot, keyfile || undefined);
    });
  };
  const pickKeyfile = async () => {
    const p = await openDialog({ multiple: false, directory: false });
    if (typeof p === 'string') setKeyfile(p);
  };

  const ready = found?.slots.find(s => s.hmac);
  return createPortal(
    <div className="scrim" onClick={busy ? undefined : onClose}>
      <form className="dialog yk-setup" role="dialog" aria-label={removing ? t.ykRemoveTitle : t.ykSetupTitle}
        onClick={e => e.stopPropagation()} onSubmit={step === 'confirm' ? confirm : e => e.preventDefault()}>
        <h3><Icon n="usb" />{removing ? t.ykRemoveTitle : t.ykSetupTitle}</h3>
        <p className="yk-vault">{vault.name}</p>

        {step === 'find' && (
          <>
            {!found && <p className="dialog-body">{t.ykPlugIn}</p>}
            {found && ready && <p className="form-note ok" role="status"><Icon n="check_circle" />{t.ykReady.replace('{n}', String(found.serial)).replace('{s}', String(ready.slot))}</p>}
            {found && !ready && found.canProgram && <p className="dialog-body" role="status">{t.ykFree.replace('{n}', String(found.serial)).replace('{s}', String(found.freeSlot ?? 2))}</p>}
            {found && !ready && !found.canProgram && (
              <>
                <p className="form-note warn" role="status"><Icon n="info" />{found.tooOld ? t.ykOld : t.ykSlotUsed}</p>
                <button type="button" className="yk-help-toggle" aria-expanded={help} onClick={() => setHelp(h => !h)}>
                  <Icon n="chevron_right" />{t.ykHelp}
                </button>
                {help && (
                  <ol className="yk-help">
                    <li>{t.ykStep1.split('yubico.com').flatMap((part, i) => i === 0 ? [part] : [
                      <a key={i} href="https://www.yubico.com/support/download/" onClick={e => { e.preventDefault(); openExternal(e.currentTarget.href); }}>yubico.com</a>, part])}</li>
                    <li>{t.ykStep2}</li>
                    <li>{t.ykStep3}</li>
                  </ol>
                )}
              </>
            )}
            {busy && <p className="form-note" role="status"><Icon n="hourglass_top" />{t.ykFinding}</p>}
          </>
        )}

        {step === 'code' && (
          <>
            <span className="label">{t.ykCode}</span>
            <code className="yk-code">{group(code)}</code>
            <p className="dialog-body">{t.ykCodeHint}</p>
            <label className="opt yk-ack"><span>{t.ykCodeAck}</span>
              <input className="switch" type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /></label>
            <div className="yk-second">
              <button type="button" className="btn text" disabled={busy} onClick={programSecond}><Icon n="add" />{t.ykSecond}</button>
              <small className="set-hint">{second || t.ykSecondHint}</small>
            </div>
          </>
        )}

        {step === 'confirm' && (
          <>
            <p className={'form-note' + (removing ? '' : ' warn')}><Icon n={removing ? 'info' : 'warning'} />{removing ? t.ykRemoveNote : t.ykSafe1}</p>
            <span className="label">{t.ykConfirm}</span>
            <label className="textfield"><Icon n="key" />
              <input type="password" autoFocus placeholder={t.masterPassword} aria-label={t.masterPassword} value={password}
                onChange={e => { setPassword(e.target.value); setError(''); }} autoComplete="off" />
            </label>
            {backend.desktop && (
              <div className="keyfile-row">
                <button type="button" className="btn text" onClick={pickKeyfile}><Icon n="key_vertical" />{keyfile ? fileName(keyfile) : t.keyfile}</button>
                {keyfile && <button type="button" className="icon-btn" onClick={() => setKeyfile('')} aria-label={t.remove}><Icon n="close" /></button>}
              </div>
            )}
            {busy && !removing && <p className="form-note" role="status"><Icon n="usb" />{t.ykTouch}</p>}
          </>
        )}

        {error && <p className="form-error" role="alert"><Icon n="error" />{error}</p>}

        <div className="row">
          <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t.cancel}</button>
          {step === 'find' && (ready
            ? <button type="button" className="btn filled" onClick={() => { setError(''); setStep('confirm'); }}><Icon n="arrow_forward" />{t.ykUse}</button>
            : found?.canProgram
              ? <button type="button" className="btn filled" disabled={busy} onClick={program}><Icon n="usb" />{t.ykProgram}</button>
              : <button type="button" className="btn filled" disabled={busy} onClick={find}><Icon n={busy ? 'hourglass_top' : 'search'} />{t.ykFind}</button>)}
          {step === 'code' && <button type="button" className="btn filled" disabled={!ack || busy} onClick={() => { setError(''); setStep('confirm'); }}><Icon n="arrow_forward" />{t.ykUse}</button>}
          {step === 'confirm' && (
            <button type="submit" className="btn filled" disabled={busy || (!password && !keyfile)}>
              <Icon n={busy ? 'hourglass_top' : removing ? 'link_off' : 'check'} />{removing ? t.remove : t.ykUse}
            </button>
          )}
        </div>
      </form>
    </div>, document.body);
}
