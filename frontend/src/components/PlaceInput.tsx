import { useEffect, useRef, useState } from "react";
import { MapPin, Loader2, X } from "lucide-react";
import { fetchPlaceSuggestions } from "../api";
import type { PlaceSuggestion } from "../types";

interface PlaceInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: PlaceSuggestion | null;
  onChange: (place: PlaceSuggestion | null) => void;
  onTextChange?: (text: string) => void;
}

export function PlaceInput({
  id,
  label,
  placeholder,
  value,
  onChange,
  onTextChange,
}: PlaceInputProps) {
  const [query, setQuery] = useState(value?.label ?? "");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value?.label ?? "");
  }, [value]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    if (value && query === value.label) {
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setOpen(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const items = await fetchPlaceSuggestions(trimmed, controller.signal);
        setSuggestions(items);
        setOpen(true);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setError((err as Error).message);
          setSuggestions([]);
        }
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, value]);

  const handleSelect = (item: PlaceSuggestion) => {
    onChange(item);
    setQuery(item.label);
    onTextChange?.(item.label);
    setOpen(false);
    setSuggestions([]);
  };

  return (
    <div className="field-group" ref={containerRef}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="autocomplete-wrap">
        <MapPin className="input-icon" size={16} />
        <input
          id={id}
          type="text"
          className="text-input has-icon"
          placeholder={placeholder}
          value={query}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value);
            onTextChange?.(e.target.value);
            if (value) onChange(null);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
        />
        {loading && <Loader2 className="input-spinner spin" size={15} />}
        {!loading && query && (
          <button
            type="button"
            className="clear-btn"
            aria-label={`Clear ${label}`}
            onClick={() => {
              setQuery("");
              onTextChange?.("");
              onChange(null);
              setSuggestions([]);
              setOpen(false);
            }}
          >
            <X size={14} />
          </button>
        )}

        {open && (
          <ul className="suggestions-list" role="listbox">
            {suggestions.length === 0 ? (
              <li className="suggestion-empty">
                {error ? error : "No matching places found"}
              </li>
            ) : (
              suggestions.map((s) => (
                <li key={`${s.lat}-${s.lon}-${s.label}`}>
                  <button
                    type="button"
                    className="suggestion-item"
                    onClick={() => handleSelect(s)}
                  >
                    {s.label}
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
