import { useEffect, useId, useState } from "react";
import { LayoutGrid, Search, X } from "lucide-react";
import { CATEGORIES } from "@/lib/constants";
import { matchesCategory } from "@/lib/categorySearch.mjs";
import { cn } from "@/lib/utils";

export const CategoryChips = ({ value, onChange, includeAll = true, multiple = false, searchOnly = false, animatedPrompt = false, compact = false, testid = "category-chip" }) => {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const prompt = "Pesquise aqui seu profissional ou sua vaga";
  const [hint, setHint] = useState(prompt);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!animatedPrompt || focused || query) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer;
    let index = 0;
    let deleting = false;
    const type = () => {
      if (motion.matches) { setHint(prompt); return; }
      setHint(prompt.slice(0, index));
      if (!deleting && index === prompt.length) {
        deleting = true;
        timer = setTimeout(type, 1100);
      } else if (deleting && index === 0) {
        deleting = false;
        timer = setTimeout(type, 250);
      } else {
        index += deleting ? -1 : 1;
        timer = setTimeout(type, deleting ? 18 : 32);
      }
    };
    const restart = () => { clearTimeout(timer); index = 0; deleting = false; type(); };
    restart();
    motion.addEventListener("change", restart);
    return () => { clearTimeout(timer); motion.removeEventListener("change", restart); };
  }, [animatedPrompt, focused, query]);
  const matches = CATEGORIES.filter(category => matchesCategory(category, query));
  const items = includeAll ? [{ slug: "todos", label: "Todos", icon: LayoutGrid }, ...matches] : matches;
  const isOn = slug => multiple ? (value || []).includes(slug) : value === slug;
  const selected = CATEGORIES.filter(category => isOn(category.slug));
  const toggle = slug => {
    if (!multiple) return onChange(slug);
    const previous = value || [];
    onChange(previous.includes(slug) ? previous.filter(item => item !== slug) : [...previous, slug]);
  };
  return (
    <div className={cn("min-w-0", compact ? "space-y-2" : "space-y-3")}>
      <label htmlFor={searchId} className={animatedPrompt ? "sr-only" : "block text-sm font-medium"}>{animatedPrompt ? prompt : compact ? "Buscar categoria" : "Pesquisar categorias e áreas de atuação"}</label>
      <div className="relative w-full">
        <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 z-10 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
        <input id={searchId} type="search" value={query} onChange={event => { setQuery(event.target.value); if (searchOnly && !event.target.value) onChange("todos"); }}
          placeholder={animatedPrompt ? (focused ? prompt : hint) : "Ex.: eletricista, limpeza, shows..."}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          autoComplete="off" maxLength={100} data-testid={testid + "-search"}
          className={cn("min-h-12 w-full border border-border bg-card py-3 pl-11 pr-12 text-base text-foreground placeholder:text-[11px] min-[390px]:placeholder:text-xs sm:placeholder:text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", compact ? "rounded-lg" : "rounded-2xl")} />
        {query && <button type="button" onClick={() => { setQuery(""); if (searchOnly) onChange("todos"); }} aria-label="Limpar pesquisa de categorias"
          className="absolute right-0 top-0 grid h-12 w-12 place-items-center"><X aria-hidden="true" className="h-4 w-4" /></button>}
      </div>
      {!searchOnly && selected.length > 0 && query && <p className="text-xs text-muted-foreground">Seleção atual: {selected.map(item => item.label).join(", ")}. Pesquisar não altera sua seleção.</p>}
      {(!searchOnly || (query.trim() && selected[0]?.label !== query)) && <div className={cn("sj-category-options flex gap-2", multiple || query ? "flex-wrap" : "no-scrollbar -mx-1 overflow-x-auto px-1 pb-1")}>
        {items.map(({ slug, label, icon: Icon }) => (
          <button key={slug} type="button" onClick={() => { toggle(slug); if(searchOnly) setQuery(slug==="todos"?"":label); }} aria-pressed={isOn(slug)}
            data-testid={testid + "-" + slug}
            className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors duration-200",
              isOn(slug) ? "border-border bg-secondary text-secondary-foreground" : "border-border bg-card text-foreground hover:border-foreground hover:text-foreground")}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />{label}
          </button>
        ))}
      </div>}
      {query && <p role="status" className="text-xs text-muted-foreground">{searchOnly && selected[0]?.label === query ? "Filtro aplicado: " + query : matches.length ? matches.length + " áreas encontradas. Selecione uma para aplicar." : "Nenhuma área encontrada. Tente outro termo ou limpe a pesquisa."}</p>}
    </div>
  );
};
