import { fmt, fmtPrice } from "../data/grilyato";
import ArticleCell from "./ArticleCell";

type Material = {
  key: string;
  art?: string;
  url?: string;
  name: string;
  qty: number;
  unit?: string;
  price: number;
  sum: number;
  missing: boolean;
  infoOnly?: boolean;
};

export default function MaterialCards({ rows }: { rows: Material[] }) {
  return (
    <div className="material-mobile-cards" aria-label="Материалы">
      {rows.map((row) => (
        <article key={row.key} className="rounded-xl border border-line bg-white p-3.5">
          <h3 className="text-[14px] font-bold leading-snug text-graphite">{row.name}</h3>
          {row.art && <div className="mt-1 text-[12px]"><ArticleCell art={row.art} url={row.url} /></div>}
          <div className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div>
              <div className="text-graphite/55">Количество</div>
              <div className="font-bold tabular text-graphite">{fmt.format(row.qty)} {row.unit || "шт"}</div>
            </div>
            <div>
              <div className="text-graphite/55">Цена за единицу</div>
              <div className="font-bold tabular text-graphite">{row.infoOnly ? "—" : row.missing ? "Нет цены" : fmtPrice(row.price)}</div>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
            <span className="text-[12px] font-semibold text-graphite/60">Сумма</span>
            <span className="text-[16px] font-extrabold tabular text-graphite">{row.infoOnly ? "—" : row.missing ? "Нет цены" : fmtPrice(row.sum)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}
