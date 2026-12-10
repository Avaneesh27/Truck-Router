import { useEffect, useRef, useState } from "react";
import { Calendar, Check } from "lucide-react";

interface DateTimePickerProps {
  id: string;
  value: string; // "YYYY-MM-DDTHH:MM"
  onChange: (next: string) => void;
}

function formatDisplay(isoLocal: string): string {
  const [datePart, timePart] = isoLocal.split("T");
  if (!datePart || !timePart) return isoLocal;
  const d = new Date(`${datePart}T${timePart}:00`);
  if (Number.isNaN(d.getTime())) return isoLocal;
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

function toIsoLocal(dateObj: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(
    dateObj.getDate()
  )}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

export function DateTimePicker({ id, value, onChange }: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [draftDate, setDraftDate] = useState(() => value.split("T")[0] ?? "");
  const [draftTime, setDraftTime] = useState(() => value.split("T")[1] ?? "08:00");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftDate(value.split("T")[0] ?? "");
    setDraftTime(value.split("T")[1] ?? "08:00");
  }, [value]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const handleOk = () => {
    if (draftDate && draftTime) {
      onChange(`${draftDate}T${draftTime}`);
    }
    setOpen(false);
  };

  const applyPreset = (hoursFromNow: number, fixedHour?: number) => {
    const d = new Date();
    if (fixedHour !== undefined) {
      d.setDate(d.getDate() + 1);
      d.setHours(fixedHour, 0, 0, 0);
    } else {
      d.setMinutes(0, 0, 0);
      d.setHours(d.getHours() + hoursFromNow);
    }
    const iso = toIsoLocal(d);
    const [dp, tp] = iso.split("T");
    setDraftDate(dp);
    setDraftTime(tp);
  };

  return (
    <div className="dt-picker-wrap" ref={wrapRef}>
      <button
        id={id}
        type="button"
        className="dt-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Select departure date and time"
      >
        <Calendar size={14} className="dt-icon" />
        <span className="dt-trigger-text">{formatDisplay(value)}</span>
      </button>

      {open && (
        <div className="dt-popover" role="dialog" aria-label="Departure date and time">
          <div className="dt-inputs-row">
            <label className="dt-field">
              <span>Date</span>
              <input
                type="date"
                className="text-input compact-input"
                value={draftDate}
                onChange={(e) => setDraftDate(e.target.value)}
              />
            </label>
            <label className="dt-field">
              <span>Time</span>
              <input
                type="time"
                className="text-input compact-input"
                value={draftTime}
                onChange={(e) => setDraftTime(e.target.value)}
              />
            </label>
          </div>
          <div className="dt-actions">
            <div className="dt-presets">
              <button type="button" className="dt-preset-btn" onClick={() => applyPreset(1)}>
                Now
              </button>
              <button
                type="button"
                className="dt-preset-btn"
                onClick={() => applyPreset(0, 8)}
              >
                Tomorrow 8 AM
              </button>
            </div>
            <div className="dt-confirm-btns">
              <button
                type="button"
                className="dt-cancel-btn"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button type="button" className="dt-ok-btn" onClick={handleOk}>
                <Check size={13} />
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
