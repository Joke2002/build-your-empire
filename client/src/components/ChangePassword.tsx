import { useState } from "react";
import { KeyRound } from "lucide-react";
import { useT } from "../i18n";
import { api } from "../lib/api";
import { Button, Field, Input, Modal, toast } from "./ui";

/** Button + dialog for changing one's own password. */
export function ChangePasswordButton({ className }: { className?: string }) {
  const { t, err } = useT();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ current: "", next: "", next2: "" });
  const [busy, setBusy] = useState(false);
  const ok = f.current && f.next.length >= 6 && f.next === f.next2;
  return (
    <>
      <Button variant="secondary" className={className} onClick={() => { setF({ current: "", next: "", next2: "" }); setOpen(true); }}><KeyRound className="size-4" /> {t("changePassword")}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("changePassword")} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button loading={busy} disabled={!ok}
        onClick={async () => { setBusy(true); try { await api("/auth/me/password", { body: { current: f.current, next: f.next } }); toast(t("passwordChanged"), "success"); setOpen(false); } catch (e) { toast(err(e), "error"); } finally { setBusy(false); } }}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <Field label={t("currentPassword")}><Input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" /></Field>
          <Field label={t("newPassword").split("(")[0].trim()} hint={t("passwordHint")}><Input type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" /></Field>
          <Field label={t("passwordRepeat")} hint={f.next2 && f.next !== f.next2 ? t("passwordsDontMatch") : undefined}><Input type="password" value={f.next2} onChange={(e) => setF({ ...f, next2: e.target.value })} autoComplete="new-password" /></Field>
        </div>
      </Modal>
    </>
  );
}
