"use client";

import Link from "next/link";
import { useState } from "react";

import { toastResult } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApplicationStatus } from "@/generated/prisma/enums";
import { statusInfo } from "@/lib/status";

import { trackApplication } from "./actions";

// "Just track it" (E40-1, plan K1; public #129 for one already sent): an
// application at any stage, its details typed in, so it needs no AI provider,
// and no resume or cover letter is written. The posting and link from the
// paste step go with it when they're there; a resume and letter can still be
// written later from its page.

const STANDS = [
  ApplicationStatus.DRAFT,
  ApplicationStatus.SENT,
  ApplicationStatus.SCREENING,
  ApplicationStatus.INTERVIEW,
  ApplicationStatus.OFFER,
  ApplicationStatus.ACCEPTED,
  ApplicationStatus.REJECTED,
  ApplicationStatus.DECLINED,
] as const;
type Stand = (typeof STANDS)[number];

/** Today in the browser's time zone, "2026-11-16". */
function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function TrackIt({
  from,
  initial,
  postingUrl,
  onPostingUrl,
  aiReady = true,
  onAdded,
  onCancel,
}: {
  /** What the paste step has: the posting, the profile, and where it was started from. */
  from: { posting: string; profileId?: string; postingId: string | null; startupId: string | null };
  initial: { company: string; role: string };
  /** The posting's link: the paste step's own, so the two never differ. */
  postingUrl: string;
  onPostingUrl: (url: string) => void;
  /** Without a provider, the form says what one would add (E40-3). */
  aiReady?: boolean;
  onAdded: (applicationId: string) => void;
  /** Leaves the form; none when it's all New application offers. */
  onCancel?: () => void;
}) {
  const [company, setCompany] = useState(initial.company);
  const [role, setRole] = useState(initial.role);
  const [status, setStatus] = useState<Stand>(ApplicationStatus.DRAFT);
  const [sentOn, setSentOn] = useState(today);
  const [deadline, setDeadline] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const sent = status !== ApplicationStatus.DRAFT;
  const missing = !company.trim() && !role.trim();

  const add = async () => {
    if (adding || missing) return;
    setAdding(true);
    const result = toastResult(
      await trackApplication({ ...from, postingUrl, company, role, status, sentOn: sent ? sentOn : null, deadline: deadline || null, note }),
    );
    setAdding(false);
    if (result.ok) onAdded(result.data);
  };

  return (
    <Card className="flex flex-col gap-5" role="form" aria-label="Just track it">
      <div className="flex flex-col gap-1">
        <h2 className="text-field font-medium">Just track it</h2>
        <p className="text-meta text-pretty text-muted">
          To keep track of a job, whether you&apos;ve applied yet or not. No resume or cover letter is written, and nothing goes to an AI model; you can write them later
          from its page{aiReady ? "" : ", once an AI provider is set up"}. The posting above is kept with it when you&apos;ve pasted it.
        </p>
        {!aiReady && (
          // E40-3: what a provider would add, for someone tracking without one.
          <p className="text-meta text-pretty text-muted">
            With an AI provider, Dossier also reads the posting, matches it against your profile and writes a tailored resume and cover letter.{" "}
            <Link href="/settings?section=ai" className="text-ink underline underline-offset-2">
              Choose one in Settings
            </Link>
            .
          </p>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Company" value={company} onChange={(event) => setCompany(event.target.value)} />
        <Input label="Role" value={role} onChange={(event) => setRole(event.target.value)} />
        <Input label="Link" type="text" inputMode="url" autoComplete="url" placeholder="https://" className="sm:col-span-2" value={postingUrl} onChange={(event) => onPostingUrl(event.target.value)} />
        <Select label="Where it stands" value={status} onChange={(event) => setStatus(event.target.value as Stand)}>
          {STANDS.map((value) => (
            <option key={value} value={value}>
              {value === ApplicationStatus.DRAFT ? "Not sent yet" : statusInfo(value).label}
            </option>
          ))}
        </Select>
        {sent ? (
          <Input label="Sent on" type="date" max={today()} value={sentOn} onChange={(event) => setSentOn(event.target.value)} />
        ) : (
          <Input label="Apply by" type="date" hint="Optional." value={deadline} onChange={(event) => setDeadline(event.target.value)} />
        )}
        <Textarea label="Note" hint="Optional. Kept with it, for you only." className="sm:col-span-2" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {onCancel && (
          <Button variant="text" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button aria-disabled={adding || missing || undefined} onClick={() => void add()}>
          {adding ? "Adding…" : "Add application"}
        </Button>
      </div>
    </Card>
  );
}
