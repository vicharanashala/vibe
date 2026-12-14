import { useState } from "react";
import { CheckCircle2, Clock3, MessageSquare, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  LEARNING_FEEDBACK_CATEGORIES,
  type LearningFeedbackCategory,
  useLearningFeedback,
} from "@/features/learning-copilot/useLearningFeedback";

const MAX_DETAILS_LENGTH = 500;

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

export function LearningFeedbackPanel() {
  const { entries, addFeedback } = useLearningFeedback();
  const [category, setCategory] = useState<LearningFeedbackCategory>(LEARNING_FEEDBACK_CATEGORIES[0]);
  const [rating, setRating] = useState(0);
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedDetails = details.trim();
    if (rating === 0) {
      setError("Choose a rating before submitting.");
      return;
    }
    if (trimmedDetails.length < 10) {
      setError("Add at least 10 characters so your feedback is useful.");
      return;
    }

    addFeedback({ category, rating, details: trimmedDetails });
    setDetails("");
    setRating(0);
    setError(null);
    setSubmitted(true);
  };

  return (
    <section className="rounded-3xl border border-neutral-200/80 bg-white p-6 shadow-sm ring-1 ring-black/[0.02] dark:border-white/[0.07] dark:bg-white/[0.03] dark:ring-white/[0.03] sm:p-7">
      <div className="grid gap-8 lg:grid-cols-[1.05fr_0.95fr]">
        <div>
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300">
              <MessageSquare className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">Help shape your experience</p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">Learning feedback</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">Tell us what made learning easier or harder today.</p>
            </div>
          </div>

          <form className="mt-6 space-y-5" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="feedback-category" className="text-xs font-semibold text-foreground">What is your feedback about?</label>
              <select id="feedback-category" value={category} onChange={(event) => setCategory(event.target.value as LearningFeedbackCategory)} className="mt-2 h-10 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30 dark:border-white/[0.1] dark:bg-white/[0.04]">
                {LEARNING_FEEDBACK_CATEGORIES.map((option) => <option key={option}>{option}</option>)}
              </select>
            </div>

            <fieldset>
              <legend className="text-xs font-semibold text-foreground">How helpful is Learning Copilot?</legend>
              <div className="mt-2 flex flex-wrap gap-2" aria-label="Rating from 1 to 5">
                {Array.from({ length: 5 }, (_, index) => {
                  const value = index + 1;
                  return <button type="button" key={value} aria-label={`${value} out of 5`} aria-pressed={rating === value} onClick={() => setRating(value)} className={`flex h-10 w-10 items-center justify-center rounded-xl border transition ${rating >= value ? "border-amber-300 bg-amber-50 text-amber-500 dark:border-amber-400/30 dark:bg-amber-400/10" : "border-neutral-200 text-neutral-300 hover:border-amber-200 hover:text-amber-400 dark:border-white/[0.1]"}`}><Star className={`h-4 w-4 ${rating >= value ? "fill-current" : ""}`} /></button>;
                })}
              </div>
            </fieldset>

            <div>
              <label htmlFor="feedback-details" className="text-xs font-semibold text-foreground">What could be improved?</label>
              <Textarea id="feedback-details" value={details} onChange={(event) => setDetails(event.target.value.slice(0, MAX_DETAILS_LENGTH))} placeholder="For example: the recommendation helped me revise graphs..." className="mt-2 min-h-24 resize-none rounded-xl text-sm" />
              <div className="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>Minimum 10 characters</span><span>{details.length}/{MAX_DETAILS_LENGTH}</span></div>
            </div>

            {error && <p role="alert" className="text-xs font-medium text-destructive">{error}</p>}
            {submitted && <p role="status" className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-4 w-4" /> Feedback saved on this device. Thank you.</p>}
            <Button type="submit" className="rounded-xl">Submit feedback</Button>
          </form>
        </div>

        <div className="rounded-2xl bg-neutral-50/80 p-5 dark:bg-white/[0.04]">
          <div className="flex items-center justify-between gap-3"><div><p className="text-sm font-bold text-foreground">Your feedback history</p><p className="mt-1 text-xs text-muted-foreground">Visible only on this device for now.</p></div><Clock3 className="h-4 w-4 text-muted-foreground" /></div>
          {entries.length === 0 ? <div className="mt-8 text-center"><MessageSquare className="mx-auto h-8 w-8 text-neutral-300 dark:text-neutral-600" /><p className="mt-3 text-sm font-medium text-foreground">No feedback yet</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Your submitted feedback will appear here.</p></div> : <div className="mt-5 space-y-3">{entries.slice(0, 4).map((entry) => <article key={entry.id} className="rounded-xl border border-neutral-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-white/[0.03]"><div className="flex items-center justify-between gap-3"><span className="rounded-full bg-violet-100 px-2 py-1 text-[10px] font-semibold text-violet-700 dark:bg-violet-400/10 dark:text-violet-300">{entry.category}</span><span className="text-[10px] text-muted-foreground">{formatDate(entry.createdAt)}</span></div><div className="mt-2 flex gap-0.5">{Array.from({ length: entry.rating }, (_, index) => <Star key={index} className="h-3 w-3 fill-amber-400 text-amber-400" />)}</div><p className="mt-2 line-clamp-2 text-xs leading-5 text-muted-foreground">{entry.details}</p></article>)}</div>}
        </div>
      </div>
    </section>
  );
}
