import { useEffect, useState } from "react";
import { Account } from "./Account";
import { Assistance } from "./Assistance";
import { useAlertCount } from "./useAlertCount";
import { Conversation } from "./Conversation";
import { DepartmentPage } from "./CareHome";
import { VisitStart } from "./VisitStart";
import { Icon } from "./Icons";
import type { Pair, Symptom, SymptomDetail } from "./visitCardData";
import { VisitGuide } from "./VisitGuide";
import { VisitCard } from "./VisitCard";
import { bookingCopy } from "./bookingCopy";
import { BookingDetail, Bookings } from "./BookingWorkspace";
import { CompanionDetail, CompanionDirectory } from "./CompanionDirectory";
import { CompanionApplication } from "./CompanionProfile";
import { companionCopy } from "./companionCopy";
import { copyFor, preferredLocale, storeLocale } from "./copy";

const pagePath = () => window.location.pathname.replace(/\/+$/, "") || "/";

export function App() {
  const [locale, setLocale] = useState(preferredLocale);
  const copy = copyFor(locale);
  const [path, setPath] = useState(pagePath);
  const [seed, setSeed] = useState<{ symptoms: Symptom[]; description: string; detail?: SymptomDetail }>();
  const [question, setQuestion] = useState<Pair>();

  function startCard(symptoms: Symptom[], description: string, detail?: SymptomDetail) {
    // No query strings, history state or storage containing visit information.
    window.history.pushState(null, "", "/card");
    setSeed({ symptoms, description, detail });
    setPath("/card");
    window.scrollTo(0, 0);
  }
  function startChat(phrase: Pair) {
    window.history.pushState(null, "", "/conversation");
    setQuestion(phrase);
    setPath("/conversation");
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    const navigate = () => setPath(pagePath());
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, []);
  useEffect(() => {
    if (seed) setSeed(undefined); // the card now owns the only editable copy
    if (question) setQuestion(undefined);
  }, [seed, question]);

  const isHome = path === "/" || path === "/departments" || path === "/conversation";
  const isCard = path === "/card" || path === "/phrases";
  const en = locale === "en";
  const isAccount = path === "/account" || path === "/account/register";
  const isDirectory = path === "/companions";
  const companion = /^\/companions\/([^/]+)$/.exec(path)?.[1];
  const isApplication = path === "/account/companion-profile";
  const isBookings = path === "/bookings";
  const isAssistance = path === "/assistance";
  const unread = useAlertCount(path);
  const bookingId = /^\/bookings\/([^/]+)$/.exec(path)?.[1];

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = copy.product;
  }, [locale, copy.product]);

  function switchLanguage() {
    const next = locale === "en" ? "zh-CN" : "en";
    storeLocale(next);
    setLocale(next);
  }

  if (path === "/conversation") return <main className="conversation-screen" id="main-content">
    <Conversation locale={locale} switchLanguage={switchLanguage} initialQuestion={question} />
  </main>;

  const navigation = [
    ["home", "/", copy.home, isHome],
    ["card", "/card", en ? "Visit card" : "就诊卡", isCard],
    ["companions", "/companions", en ? "Companions" : companionCopy(locale).find, Boolean(isDirectory || companion)],
    ["bookings", "/bookings", en ? "Bookings" : bookingCopy(locale).bookings, Boolean(isBookings || bookingId || isAssistance)],
    ["account", "/account", copy.account, isAccount || isApplication],
  ] as const;

  return (
    <>
      <a className="skip-link" href="#main-content">{copy.skip}</a>
      <header className={path === "/" ? "header visit-header" : "header"}>
        <div className="header-inner">
          <a className="wordmark" href="/"><span aria-hidden="true" className="care-mark" />{copy.product}</a>
          <nav aria-label={copy.product}>
            {navigation.map(([icon, href, label, active]) => <a href={href} key={icon}
              aria-current={active ? "page" : undefined}><Icon name={icon}/>{label}
              {icon === "bookings" && unread > 0 &&
                <span className="nav-unread" role="status" aria-label={en ? `${unread} unread alerts` : `${unread} 条未读通知`}>
                  {unread > 99 ? "99+" : unread}
                </span>}
            </a>)}
          </nav>
          {path === "/" && <a className="visit-hotline" href="tel:120" aria-label={en ? "Emergency call 120" : "紧急求助拨打120"}>
            <Icon name="phone" size={16}/><span>{en ? "Emergency" : "紧急求助"}</span> 120
          </a>}
          <button className="language" type="button" onClick={switchLanguage} lang={locale === "en" ? "zh-CN" : "en"}>
            <Icon name="language" size={18} />{copy.switchLanguage}
          </button>
        </div>
      </header>
      <main id="main-content" tabIndex={-1}>
        {path === "/" && <VisitStart locale={locale} startCard={startCard} startChat={startChat} />}
        {path === "/departments" && <DepartmentPage locale={locale} startCard={startCard} startChat={startChat} />}
        {isCard && <VisitCard locale={locale} initialSymptoms={seed?.symptoms ?? []} initialDescription={seed?.description}
          initialDetail={seed?.detail} startChat={startChat} phrasesOnly={path === "/phrases"} />}
        {path === "/guide" && <VisitGuide locale={locale} />}
        {isDirectory && <CompanionDirectory locale={locale} startChat={startChat} />}
        {companion && <CompanionDetail id={companion} locale={locale} />}
        {isApplication && <CompanionApplication locale={locale} />}
        {isAssistance && <Assistance locale={locale} />}
        {isBookings && <Bookings locale={locale} unread={unread} />}
        {bookingId && <BookingDetail key={bookingId} id={bookingId} locale={locale} />}
        {isAccount && <Account copy={copy} locale={locale} mode={path === "/account/register" ? "register" : "signin"} />}
        {!isHome && !isCard && path !== "/guide" && !isAccount && !isDirectory && !companion && !isApplication && !isBookings && !isAssistance && !bookingId && (
          <section className="panel account">
            <h1>{copy.missingPage}</h1>
            <a className="button primary" href="/">{copy.backHome}</a>
          </section>
        )}
      </main>
    </>
  );
}
