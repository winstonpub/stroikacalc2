/* ============================================================================
 * ФАЙЛ: src/components/SiteFooter.tsx — Общий подвал (нижний блок) всех страниц сайта
 * ЗА ЧТО ОТВЕЧАЕТ: Отображает нижнюю тёмную секцию с логотипом, колонкой ссылок «Калькуляторы», колонкой информации «Магазин», кнопкой «Настройка» (переход в админку) и нижней строкой копирайта с текущим годом.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Заголовки колонок, все ссылки и строки информации приходят из useSiteSettings() (настраиваются в «Администрировании» #/admin и синхронизируются через Google-таблицу).
 * КАК ИЗМЕНИТЬ:
 *   — Названия колонок, ссылки и контактные строки редактируйте прямо на странице #/admin в блоке «Нижний блок с логотипом».
 *   — Текст кнопки «Настройка» или самую нижнюю подпись «Челябинск · Калькуляторы Стройка» можно изменить внизу этого файла.
 * ========================================================================= */

import { ArrowUpRight, SlidersHorizontal } from "lucide-react";
import { useSiteSettings } from "../data/siteSettings";
import { cn } from "../utils/cn";
import { toHref } from "../utils/router";
import { FooterIcon } from "./FooterIcon";
import { FooterLogoMark } from "./Header";

export default function SiteFooter() {
  const { footer, logo: logoSettings } = useSiteSettings();
  const logo = logoSettings.footer;
  const links = footer.links.filter((item) => item.enabled);
  const info = footer.info.filter((item) => item.enabled);

  return (
    <footer className="bg-ink text-white">
      <div className="mx-auto max-w-[1400px] px-4 py-9 lg:px-8 lg:py-12">
        <div className="flex flex-col gap-8 sm:flex-row sm:flex-wrap sm:gap-x-16 lg:flex-nowrap lg:justify-between">
          {logo.visible && (
            <div className={cn("shrink-0", logo.align === "center" && "text-center", logo.align === "right" && "text-right")}>
              <a href={toHref("/")} aria-label="Челябинск Стройка — на главную"
                className="inline-flex items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-pro"
                style={{ transform: `translate(${logo.offsetX}px, ${logo.offsetY}px)` }}>
                <FooterLogoMark height={Math.min(logo.height, 200)} />
              </a>
              <p className="mt-2 text-[13px] text-white/55">Калькуляторы строительных материалов</p>
            </div>
          )}
          {links.length > 0 && (
            <nav aria-label={footer.calculatorsTitle.trim() || "Разделы сайта"}>
              <h2 className="mb-3 text-[12px] font-extrabold uppercase tracking-[0.14em] text-white/55">{footer.calculatorsTitle}</h2>
              <ul className="space-y-2 text-[14px] font-semibold text-white/80">
                {links.map((item) => {
                  const external = /^https?:\/\//i.test(item.href.trim());
                  return (
                    <li key={item.id}>
                      <a href={external ? item.href : toHref(item.href)}
                        target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined}
                        className="inline-flex items-center gap-1.5 rounded transition-colors hover:text-pro focus-visible:outline focus-visible:outline-2 focus-visible:outline-pro">
                        {item.label}{external && <ArrowUpRight size={13} aria-hidden="true" />}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          {info.length > 0 && (
            <section>
              <h2 className="mb-3 text-[12px] font-extrabold uppercase tracking-[0.14em] text-white/55">{footer.storeTitle}</h2>
              <ul className="space-y-3 text-[14px] leading-relaxed text-white/80">
                {info.map((item) => (
                  <li key={item.id} className="flex items-start gap-2.5">
                    <FooterIcon name={item.icon} size={16} className="mt-1 shrink-0 text-pro" />
                    <span>{item.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
          <span className="text-[12px] font-medium text-white/45">Челябинск · Калькуляторы Стройка · {new Date().getFullYear()}</span>
          <a href={toHref("/admin")}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[12px] font-semibold text-white/55 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-pro">
            <SlidersHorizontal size={14} aria-hidden="true" /> Настройка
          </a>
        </div>
      </div>
    </footer>
  );
}
