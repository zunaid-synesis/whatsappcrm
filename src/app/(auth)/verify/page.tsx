"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Fingerprint, KeyRound, Loader2, LogOut } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNext, verifiedFactors, type FactorLike } from "@/lib/auth/mfa";
import { passkeyErrorMessage, passkeysSupported } from "@/lib/auth/passkey-errors";

export default function VerifyPage() {
  return (
    <Suspense fallback={null}>
      <VerifyInner />
    </Suspense>
  );
}

/** Second step of sign-in: a passkey (fingerprint, face, device PIN) or a code from an authenticator app. */
function VerifyInner() {
  const t = useTranslations("TwoStep");
  const next = safeNext(useSearchParams().get("next"));
  const supabase = createClient();
  const [factors, setFactors] = useState<FactorLike[] | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"code" | "passkey" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ data: aal }, { data: list }] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.auth.mfa.listFactors()]);
      if (cancelled) return;
      if (!aal?.currentLevel) {
        window.location.href = "/login";
        return;
      }
      const verified = verifiedFactors(list?.all as FactorLike[] | undefined);
      if (aal.currentLevel === "aal2" || !verified.length) {
        window.location.href = next;
        return;
      }
      setFactors(verified);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, next]);

  const totp = factors?.find((f) => f.factor_type === "totp");
  const passkeys = factors?.filter((f) => f.factor_type === "webauthn") ?? [];
  const canPasskey = passkeys.length > 0 && passkeysSupported();

  const done = () => {
    // Full navigation so the middleware sees the new aal2 cookies.
    window.location.href = next;
  };
  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totp) return;
    setBusy("code");
    setError(null);
    const { error: err } = await supabase.auth.mfa.challengeAndVerify({ factorId: totp.id, code: code.replace(/\s/g, "") });
    if (err) {
      setError(t("wrongCode"));
      setBusy(null);
      return;
    }
    done();
  };
  const tryPasskey = async () => {
    setBusy("passkey");
    setError(null);
    // Any of their passkeys will do; try each until one works on this device.
    for (const f of passkeys) {
      const { error: err } = await supabase.auth.mfa.webauthn.authenticate({ factorId: f.id });
      if (!err) return done();
      const msg = passkeyErrorMessage(err, t);
      if (msg !== null) {
        setError(msg);
        break;
      }
    }
    setBusy(null);
    setError((e) => e ?? t("passkeyFailed"));
  };
  const signOut = async () => {
    await supabase.auth.signOut();
    window.location.href = "/login";
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <BrandMark size="lg" className="mx-auto mb-2 block" />
          <CardTitle className="text-xl text-foreground">{t("verifyTitle")}</CardTitle>
          <CardDescription className="text-muted-foreground">{t("verifyDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!factors ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          ) : (
            <>
              {error && <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-500">{error}</div>}
              {canPasskey && (
                <Button className="h-11 w-full" disabled={busy !== null} onClick={() => void tryPasskey()}>
                  {busy === "passkey" ? <Loader2 className="size-4 animate-spin" /> : <Fingerprint className="size-4" />} {t("usePasskey")}
                </Button>
              )}
              {passkeys.length > 0 && !passkeysSupported() && <p className="text-xs text-muted-foreground">{t("passkeyNotHere")}</p>}
              {canPasskey && totp && <p className="text-center text-xs text-muted-foreground">{t("or")}</p>}
              {totp && (
                <form onSubmit={submitCode} className="space-y-2">
                  <label htmlFor="code" className="text-sm text-muted-foreground">
                    {t("codeLabel")}
                  </label>
                  <Input
                    id="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus={!canPasskey}
                    maxLength={8}
                    placeholder="123456"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ""))}
                    className="text-center font-mono text-lg tracking-[0.4em]"
                  />
                  <Button type="submit" variant={canPasskey ? "outline" : "default"} className="w-full" disabled={busy !== null || code.replace(/\s/g, "").length !== 6}>
                    {busy === "code" ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} {t("verify")}
                  </Button>
                </form>
              )}
              {!totp && !canPasskey && <p className="text-sm text-muted-foreground">{t("noMethodHere")}</p>}
              <p className="text-xs text-muted-foreground">{t("lostAccess")}</p>
              <Button variant="ghost" size="sm" className="w-full" onClick={() => void signOut()}>
                <LogOut className="size-4" /> {t("signOut")}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
