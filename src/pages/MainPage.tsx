/* ============================================================================
 * ФАЙЛ: src/pages/MainPage.tsx — Главная страница сайта (#/)
 * ЗА ЧТО ОТВЕЧАЕТ: Выводит приветственный баннер «Калькуляторы Стройка», плашки преимуществ (динамический срок доставки «Сегодня»/«Завтра» и «1 минута до готовой сметы»), витрину «Выберите Калькулятор» из 4 выровненных карточек и общий подвал.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Карточки калькуляторов берутся из массива systems прямо в этом файле, срок доставки («Сегодня» до 16:00, «Завтра» с 16:00 по Челябинску) — из хука useChelyabinskDelivery(), фотографии — из папки public/images/.
 * КАК ИЗМЕНИТЬ:
 *   — Чтобы изменить тексты, теги, картинки или ссылки карточек в блоке «Выберите Калькулятор», отредактируйте массив systems ниже.
 *   — Чтобы поменять главный заголовок, подзаголовок или фоновое фото баннера, отредактируйте секцию id="top".
 * ========================================================================= */

import { motion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  Clock3,
  Grid3X3,
  House,
  Layers3,
  MapPin,
  Rows3,
} from "lucide-react";
import SiteFooter from "../components/SiteFooter";
import { useChelyabinskDelivery } from "../hooks/useChelyabinskDelivery";
import { useSiteSettings } from "../data/siteSettings";
import { assetUrl, extractRoutePath, toHref } from "../utils/router";

const ease = [0.22, 1, 0.36, 1] as const;

/* БЛОК: Список карточек в разделе «Выберите Калькулятор» (systems)
 * ЗА ЧТО ОТВЕЧАЕТ: Определяет все карточки калькуляторов на главной странице (Грильято, Армстронг, Кровля, Сайдинг).
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Тексты, теги, адреса перехода href и иконки заданы в этом массиве; картинки лежат в public/images/.
 * КАК ИЗМЕНИТЬ: Отредактируйте name (крупное название), eyebrow (жёлтая подпись), description (описание), image (путь к фото в public/), href (ссылка на страницу), tags (список плашек) или добавьте новый объект для нового калькулятора. */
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

/* БЛОК: Компонент главной страницы (MainPage)
 * ЗА ЧТО ОТВЕЧАЕТ: Собирает воедино верхний Hero-экран, каталог калькуляторов и нижний блок (подвал) сайта.
 * ОТКУДА БЕРЁТ ИНФОРМАЦИЮ: Срок доставки deliveryDay из useChelyabinskDelivery(), список систем из массива systems выше и подвал из src/components/SiteFooter.tsx.
 * КАК ИЗМЕНИТЬ: Каждый внутренний экран подписан ниже — правьте нужный текст или классы прямо внутри соответствующего <section>. */
export default function MainPage() {
  const deliveryDay = useChelyabinskDelivery();
  const settings = useSiteSettings();
  /* Карточка показывается, пока в админке не выключена кнопка «Главная» (флаг onHome); пункт меню шапки управляется отдельно */
  const visibleSystems = systems.filter((system) => {
    const item = settings.menu.find((entry) => extractRoutePath(entry.href) === system.href);
    return !item || item.onHome !== false;
  });

  return (
    <>
      {/* БЛОК: Верхний приветственный экран «Калькуляторы Стройка» (id="top") | ЗА ЧТО ОТВЕЧАЕТ: Крупный баннер с заголовком, кнопкой прокрутки к каталогу и двумя карточками преимуществ | ОТКУДА ДАННЫЕ: Фоновое фото images/grilyato-hero.jpg и день доставки deliveryDay (зависит от 16:00 по Челябинску) | КАК ИЗМЕНИТЬ: Поменяйте текст внутри <h1> и <p>, фото в <img src="..."> или подписи плашек в массиве с deliveryDay и "1 минута" */}
      <section id="top" className="relative isolate min-h-[620px] overflow-hidden bg-graphite text-white lg:min-h-[680px]">
        <div className="absolute inset-0">
          <img
            src={assetUrl("images/main-hero.jpg")}
            alt="Современный интерьер с подвесным потолком"
            className="h-full w-full object-cover object-center opacity-50"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-graphite via-graphite/90 to-graphite/25" />
          <div className="absolute inset-0 bg-gradient-to-t from-graphite/95 via-transparent to-graphite/45" />
          <div className="absolute -right-32 top-20 h-[30rem] w-[30rem] rounded-full bg-pro/10 blur-[110px]" />
        </div>

        <div className="relative mx-auto flex min-h-[620px] max-w-[1400px] flex-col justify-center px-4 pb-12 pt-16 lg:min-h-[680px] lg:px-8 lg:pb-16 lg:pt-24">
          <div className="max-w-4xl">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.02, ease }}
              className="mb-5 inline-flex items-center gap-2 rounded-full border border-pro/35 bg-graphite/55 px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-[0.17em] text-pro backdrop-blur"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-pro shadow-[0_0_12px_#ffcb05]" />
              Расчёт материалов и сметы
            </motion.div>
            <motion.h1
              initial={{ opacity: 0, y: 32 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.08, ease }}
              className="text-[44px] font-black leading-[0.98] tracking-[-0.02em] sm:text-[64px] lg:text-[84px]"
            >
              Калькуляторы<br className="sm:hidden" /> <span className="text-pro">Стройка</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.18, ease }}
              className="mt-5 max-w-2xl text-[16px] leading-relaxed text-white/70 lg:text-[18px]"
            >
              Подберите материалы для потолка, кровли или фасада и получите понятную смету с характеристиками и количеством.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.9, delay: 0.28, ease }}
              className="mt-8 flex flex-wrap items-center gap-3"
            >
              <a
                href="#systems"
                className="group inline-flex h-[52px] items-center gap-2.5 rounded-2xl bg-pro px-7 text-[15px] font-extrabold text-graphite transition-all hover:gap-4 hover:bg-pro-soft"
              >
                Рассчитать материалы
                <ArrowRight size={19} strokeWidth={2.6} className="transition-transform group-hover:translate-x-0.5" />
              </a>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 28 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 0.42, ease }}
            className="mt-12 grid max-w-[760px] grid-cols-2 gap-3 sm:grid-cols-3"
          >
            {[
              { Icon: MapPin, value: deliveryDay, label: "доставка по Челябинску" },
              { Icon: Clock3, value: "1 минута", label: "до готовой сметы" },
              { Icon: BadgeCheck, value: "4 направления", label: "расчёты для стройки и ремонта" },
            ].map((item) => (
              <div
                key={item.label}
                className="group rounded-2xl border border-white/10 bg-graphite/55 px-4 py-4 backdrop-blur-md transition-all duration-300 hover:-translate-y-1 hover:border-pro/50 hover:bg-graphite/75"
              >
                <item.Icon size={17} strokeWidth={2.2} className="mb-3 text-pro transition-transform group-hover:scale-110" />
                <div className="text-[22px] font-black leading-none tabular lg:text-[25px]">{item.value}</div>
                <div className="mt-1.5 text-[12px] leading-snug text-white/60">{item.label}</div>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* БЛОК: Каталог систем «Выберите Калькулятор» (id="systems") | ЗА ЧТО ОТВЕЧАЕТ: Выводит карточки калькуляторов. Карточки, выключенные кнопкой «Главная» в админке, не показываются | ОТКУДА ДАННЫЕ: Массив systems и флаг onHome из settings.menu */}
      {visibleSystems.length > 0 && <section id="systems" className="scroll-mt-[130px] bg-smoke py-14 lg:py-20">
        <div className="mx-auto max-w-[1400px] px-4 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.7, ease }}
            className="mb-9 flex flex-col gap-5 sm:mb-11 sm:flex-row sm:items-end sm:justify-between"
          >
            <div>
              <div className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-pro-dark">Четыре понятных инструмента</div>
              <h2 className="text-[32px] font-black leading-[1.02] tracking-[-0.01em] lg:text-[46px]">
                Что будем считать?
              </h2>
              <p className="mt-3 max-w-xl text-[14px] leading-relaxed text-ink/60 sm:text-[15px]">
                Выберите направление — калькулятор подскажет состав системы, количество материалов и ориентир по стоимости.
              </p>
            </div>
            <a href="#top" className="hidden items-center gap-2 self-start rounded-full border border-line bg-white px-4 py-2.5 text-[12px] font-bold text-ink/70 transition-colors hover:border-pro hover:text-ink sm:inline-flex">
              Наверх <ArrowRight size={14} className="-rotate-90" />
            </a>
          </motion.div>

          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            {visibleSystems.map(({ name, eyebrow, description, image, href, action, tags, Icon }, index) => (
              <motion.a
                key={name}
                href={toHref(href)}
                initial={{ opacity: 0, y: 28 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.75, delay: index * 0.1, ease }}
                className="group relative flex min-h-[390px] overflow-hidden rounded-[1.65rem] border border-line bg-graphite text-white shadow-[0_12px_34px_rgba(20,25,27,0.12)] transition-[border-color,box-shadow] duration-300 hover:border-pro/70 hover:shadow-[0_20px_42px_rgba(20,25,27,0.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-pro motion-reduce:transition-none"
              >
                <img
                  src={assetUrl(image)}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover opacity-65 transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-graphite via-graphite/80 to-graphite/15" />
                <div className="relative flex w-full flex-col items-start p-6 lg:p-7">
                  <div className="mb-5 grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-pro text-graphite">
                    <Icon size={21} strokeWidth={2.3} />
                  </div>
                  <div className="mt-auto text-[11px] font-extrabold uppercase tracking-[0.14em] text-pro">{eyebrow}</div>
                  <h3 className="mt-1.5 text-[32px] font-black leading-none tracking-[-0.02em]">{name}</h3>
                  <p className="mt-3 text-[14px] leading-relaxed text-white/80">{description}</p>
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {tags.map((tag) => (
                      <span key={tag} className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold text-white/85">
                        {tag}
                      </span>
                    ))}
                  </div>
                  <span className="mt-5 flex w-full items-center justify-between gap-2 rounded-xl bg-pro px-4 py-3 text-[14px] font-extrabold text-graphite transition-colors group-hover:bg-pro-soft">
                    {action}
                    <ArrowRight size={17} strokeWidth={2.5} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                  </span>
                </div>
              </motion.a>
            ))}
          </div>
        </div>
      </section>}

      {/* БЛОК: Подвал сайта | ЗА ЧТО ОТВЕЧАЕТ: Нижний блок с логотипом, ссылками, контактами магазина и кнопкой «Настройка» | ОТКУДА ДАННЫЕ: src/components/SiteFooter.tsx и настройки админки | КАК ИЗМЕНИТЬ: На странице «Администрирование» (#/admin) */}
      <SiteFooter />
    </>
  );
}
