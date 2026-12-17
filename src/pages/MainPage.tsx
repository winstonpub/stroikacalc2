/* ============================================================================
 * ФАЙЛ: src/pages/MainPage.tsx — Главная страница сайта (#/)
 * ЗА ЧТО ОТВЕЧАЕТ: Приветственный экран, преимущества, каталог строительных калькуляторов и подвал.
 * ВАЖНО: Сохранены исходные фирменные цвета, тексты систем, адреса страниц, настройки видимости и логика доставки.
 * ============================================================================ */

import { motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  Grid3X3,
  House,
  Layers3,
  Rows3,
} from "lucide-react";
import SiteFooter from "../components/SiteFooter";
import { useChelyabinskDelivery } from "../hooks/useChelyabinskDelivery";
import { useSiteSettings } from "../data/siteSettings";
import { assetUrl, extractRoutePath, toHref } from "../utils/router";

const ease = [0.22, 1, 0.36, 1] as const;

const systems = [
  {
    name: "Грильято",
    eyebrow: "Ячеистый потолок",
    description:
      "Алюминиевая решётчатая система для торговых залов, офисов и общественных пространств.",
    image: "images/grilyato-hero.jpg",
    href: "/grilyato",
    action: "Открыть калькулятор",
    tags: ["50×50", "75×75", "100×100"],
    Icon: Grid3X3,
  },
  {
    name: "Армстронг",
    eyebrow: "Модульный потолок",
    description:
      "Практичная система с плитами 600×600 для акустического комфорта и быстрого доступа к коммуникациям.",
    image: "images/armstrong-hero.jpg",
    href: "/armstrong",
    action: "Открыть калькулятор",
    tags: ["600×600", "Т-24", "НГ"],
    Icon: Layers3,
  },
  {
    name: "Кровля",
    eyebrow: "Листовая кровля",
    description:
      "Профилированные листы и ондулин для скатных крыш частных домов, дач и хозяйственных построек.",
    image: "images/roof-hero.jpg",
    href: "/roof",
    action: "Открыть калькулятор",
    tags: ["С20", "С8", "Монтерей", "Ондулин"],
    Icon: House,
  },
  {
    name: "Сайдинг",
    eyebrow: "Обшивка фасада",
    description:
      "Панельная ПВХ-система для наружной отделки стен: защита фасада и аккуратный внешний вид дома.",
    image: "images/siding-hero.jpg",
    href: "/siding",
    action: "Открыть калькулятор",
    tags: ["ПВХ", "3000 × 203 мм", "Учёт обрезков"],
    Icon: Rows3,
  },
];

export default function MainPage() {
  const deliveryDay = useChelyabinskDelivery();
  const settings = useSiteSettings();
  const visibleSystems = systems.filter((system) => {
    const item = settings.menu.find((entry) => extractRoutePath(entry.href) === system.href);
    return !item || item.onHome !== false;
  });

  return (
    <>
      <section id="top" className="relative isolate overflow-hidden bg-graphite text-white">
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-[58%] lg:block">
          <img
            src={assetUrl("images/main-hero.jpg")}
            alt="Современный интерьер с подвесным потолком"
            className="h-full w-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-graphite via-graphite/65 to-graphite/10" />
          <div className="absolute inset-0 bg-gradient-to-t from-graphite/45 to-transparent" />
        </div>
        <div className="pointer-events-none absolute -right-28 -top-40 -z-10 h-[520px] w-[520px] rounded-full border border-white/[0.07]" />
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-[360px] w-[360px] rounded-full border border-white/[0.07]" />

        <div className="mx-auto grid max-w-[1400px] items-center gap-10 px-4 pb-14 pt-14 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:px-8 lg:pb-20 lg:pt-20">
          <div className="max-w-3xl">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease }}
              className="mb-6 inline-flex items-center gap-2 rounded-full border border-pro/35 bg-pro/10 px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-pro"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-pro" />
              Челябинск · Строительные расчёты
            </motion.div>
            <motion.h1
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.06, ease }}
              className="max-w-[780px] text-[clamp(2.7rem,6vw,5.6rem)] font-black leading-[0.98] tracking-[-0.055em]"
            >
              Калькуляторы <span className="text-pro">Стройка</span>
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.15, ease }}
              className="mt-6 max-w-xl text-[16px] leading-[1.75] text-white/68 sm:text-[18px]"
            >
              Удобные расчёты с характеристиками материалов — чтобы быстро оценить объём работ и подготовить смету.
            </motion.p>
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.23, ease }}
              className="mt-8 flex flex-wrap items-center gap-4"
            >
              <a
                href="#systems"
                className="group inline-flex min-h-[54px] items-center justify-center gap-3 rounded-xl bg-pro px-6 text-[14px] font-extrabold text-graphite shadow-[0_8px_24px_rgba(255,203,5,0.16)] transition duration-200 hover:-translate-y-0.5 hover:bg-pro-soft hover:shadow-[0_12px_28px_rgba(255,203,5,0.22)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-graphite"
              >
                Выбрать калькулятор
                <ArrowRight size={18} strokeWidth={2.6} className="transition-transform group-hover:translate-x-1" />
              </a>
              <span className="inline-flex items-center gap-2 text-[13px] font-medium text-white/55">
                <CheckCircle2 size={16} className="text-pro" />
                Расчёты для стройки и отделки
              </span>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.16, ease }}
            className="relative mx-auto w-full max-w-[570px] lg:hidden"
          >
            <img
              src={assetUrl("images/main-hero.jpg")}
              alt="Современный интерьер с подвесным потолком"
              className="h-[220px] w-full rounded-2xl object-cover opacity-90 shadow-2xl sm:h-[280px]"
            />
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-t from-graphite/35 to-transparent" />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.3, ease }}
            className="grid grid-cols-2 gap-3 sm:gap-4 lg:self-end"
          >
            {[
              { value: deliveryDay, label: "доставка по Челябинску" },
              { value: "1 минута", label: "до готовой сметы" },
            ].map((item) => (
              <div
                key={item.label}
                className="min-h-[104px] rounded-2xl border border-white/10 bg-white/[0.055] p-4 backdrop-blur-md transition-colors hover:border-pro/40 sm:p-5"
              >
                <div className="text-[25px] font-black leading-none tracking-tight text-white sm:text-[29px]">{item.value}</div>
                <div className="mt-2 text-[11px] leading-snug text-white/55 sm:text-[12px]">{item.label}</div>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {visibleSystems.length > 0 && (
        <section id="systems" className="scroll-mt-[130px] bg-smoke py-14 sm:py-16 lg:py-20">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-80px" }}
              transition={{ duration: 0.6, ease }}
              className="mb-8 flex flex-col justify-between gap-3 sm:mb-10 sm:flex-row sm:items-end"
            >
              <div>
                <div className="mb-3 text-[11px] font-extrabold uppercase tracking-[0.18em] text-graphite/45">Каталог решений</div>
                <h2 className="text-[32px] font-black leading-[1.04] tracking-[-0.045em] text-graphite sm:text-[42px] lg:text-[48px]">
                  Выберите калькулятор
                </h2>
              </div>
              <p className="max-w-sm text-[13px] leading-relaxed text-graphite/55 sm:text-right">
                Выберите нужную систему, чтобы перейти к параметрам и расчёту материалов.
              </p>
            </motion.div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {visibleSystems.map(({ name, eyebrow, description, image, href, action, tags, Icon }, index) => (
                <motion.a
                  key={name}
                  href={toHref(href)}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-50px" }}
                  transition={{ duration: 0.55, delay: index * 0.07, ease }}
                  className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_2px_10px_rgba(20,25,27,0.035)] transition duration-300 hover:-translate-y-1 hover:border-pro/70 hover:shadow-[0_16px_34px_rgba(20,25,27,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pro focus-visible:ring-offset-2"
                >
                  <div className="relative h-[172px] overflow-hidden bg-graphite sm:h-[185px]">
                    <img
                      src={assetUrl(image)}
                      alt={`${eyebrow}: ${name}`}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.045]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-graphite/55 via-transparent to-transparent" />
                    <div className="absolute left-4 top-4 grid h-10 w-10 place-items-center rounded-xl bg-pro text-graphite shadow-sm">
                      <Icon size={20} strokeWidth={2.3} />
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-5 sm:p-5">
                    <div className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-graphite/45">{eyebrow}</div>
                    <h3 className="mt-1.5 text-[26px] font-black leading-tight tracking-[-0.035em] text-graphite">{name}</h3>
                    <p className="mt-2.5 min-h-[72px] text-[13px] leading-[1.65] text-graphite/62">{description}</p>
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <span key={tag} className="rounded-md bg-smoke px-2.5 py-1 text-[10px] font-bold text-graphite/65">
                          {tag}
                        </span>
                      ))}
                    </div>
                    <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-[12px] font-extrabold text-graphite">
                      <span>{action}</span>
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-pro text-graphite transition duration-200 group-hover:translate-x-0.5 group-hover:bg-pro-dark">
                        <ArrowRight size={15} strokeWidth={2.5} />
                      </span>
                    </div>
                  </div>
                </motion.a>
              ))}
            </div>
          </div>
        </section>
      )}

      <SiteFooter />
    </>
  );
}
