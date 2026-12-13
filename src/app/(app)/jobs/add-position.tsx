"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { useState, type FormEvent } from "react";

import { toastResult } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import { addPositionByHand } from "./actions";

const EMPTY = { title: "", company: "", url: "", place: "", salary: "", description: "" };

/**
 * "Add a position" (E40-2, plan K2): one found somewhere no portal reaches,
 * typed in and kept under Saved as added by you. Nothing goes to an AI model.
 * From there it becomes an application like any other posting: Start
 * application writes it, or just tracks it.
 */
export function AddPosition() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (name: keyof typeof EMPTY) => (event: { target: { value: string } }) => setFields((current) => ({ ...current, [name]: event.target.value }));
  const missing = !fields.title.trim() && !fields.company.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || missing) return;
    setBusy(true);
    const result = toastResult(await addPositionByHand(fields));
    setBusy(false);
    if (!result.ok) return;
    setOpen(false);
    setFields(EMPTY);
    router.push("/jobs?show=saved", { scroll: false });
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <Button variant="secondary" size="sm">
          <Plus size={14} aria-hidden="true" />
          Add a position
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-32px)] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 overflow-y-auto rounded-dialog border border-line-popover bg-card p-6 shadow-menu">
          <div className="flex flex-col gap-1">
            <Dialog.Title className="font-serif text-[22px] leading-tight">Add a position</Dialog.Title>
            <Dialog.Description className="text-meta text-pretty text-muted">
              One you found somewhere Dossier doesn&apos;t search. It goes under Saved, and nothing goes to an AI model. The posting&apos;s text is optional:
              you&apos;ll need it to have documents written, not to keep track.
            </Dialog.Description>
          </div>
          <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Title" value={fields.title} onChange={set("title")} />
              <Input label="Company" value={fields.company} onChange={set("company")} />
              {/* Text, not url: "jobs.example/42" is taken too, with https:// added on the server. */}
              <Input label="Link" type="text" inputMode="url" autoComplete="url" placeholder="https://" className="sm:col-span-2" value={fields.url} onChange={set("url")} />
              <Input label="Place" placeholder="City, or Remote" value={fields.place} onChange={set("place")} />
              <Input label="Salary" hint="As the posting says it." value={fields.salary} onChange={set("salary")} />
              <Textarea label="The posting's text" hint="Optional." className="sm:col-span-2" textareaClassName="min-h-28" value={fields.description} onChange={set("description")} />
            </div>
            <div className="flex flex-wrap justify-end gap-2.5">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" aria-disabled={busy || missing || undefined}>
                {busy ? "Adding…" : "Add to Saved"}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
