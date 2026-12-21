import { FormEvent, useEffect, useRef, useState } from 'react';
import { GetStaticPropsContext } from 'next';
import Head from 'next/head';
import Image from 'next/legacy/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import FaviconLinks from '@/components/SEO/FaviconLinks';
import hood from '@/components/AIGenerator/gallery/hood.png';
import profile from '@/components/AIGenerator/gallery/profile.webp';
import curls from '@/components/AIGenerator/gallery/curls.webp';
import {
  getCanonicalUrl,
  getHreflangLinks,
  getDefaultHreflangUrl,
} from '@/lib/seo';
import { event } from '@/lib/ga';
import { teamPlans, teamSource } from '@/lib/team';
import styles from '@/styles/Team.module.css';

function TeamExample() {
  const { t } = useTranslation('team');
  const [photos, setPhotos] = useState(false);
  return (
    <figure className={styles.example}>
      <div className={styles.sheet}>
        <div className={styles.caption}>
          <span aria-hidden="true">✳︎</span> Pine Studio
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[profile, hood, curls].map((image, index) => {
            const number = [2, 1, 3][index];
            const src = photos
              ? `https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/public/static-resource/ai-image-demo${number}-original.png`
              : image.src;
            return (
              <div key={image.src} className="text-center">
                <div className="relative aspect-square rounded-lg overflow-hidden">
                  <Image
                    key={src}
                    className={
                      !photos && image === hood ? styles.hood : undefined
                    }
                    src={src}
                    alt={`${t(photos ? 'photos' : 'avatars')} ${index + 1}`}
                    layout="fill"
                    objectFit="cover"
                    unoptimized
                    priority={!photos}
                  />
                </div>
                <span className={styles.person}>
                  {['Alex', 'Kai', 'Sam'][index]}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className={styles.toggle}>
        {[false, true].map((show) => (
          <button
            key={String(show)}
            type="button"
            aria-pressed={photos === show}
            onClick={() => setPhotos(show)}
          >
            {t(show ? 'photos' : 'avatars')}
          </button>
        ))}
      </div>
      <figcaption>{t('example')}</figcaption>
    </figure>
  );
}

export default function TeamPage({ demo }: { demo: boolean }) {
  const { t } = useTranslation('team');
  const router = useRouter();
  const locale = router.locale || 'en';
  const source = teamSource(router.query.from);
  const [seats, setSeats] = useState<number>();
  const [status, setStatus] = useState<
    'idle' | 'sending' | 'joined' | 'error' | 'limit'
  >('idle');
  const tracked = useRef(false);
  useEffect(() => {
    if (!demo && router.isReady && !tracked.current) {
      tracked.current = true;
      event({
        action: 'team_page_view',
        params: { team_source: source, language: locale },
      });
    }
  }, [demo, router.isReady, source, locale]);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!seats || status === 'sending' || status === 'joined') return;
    if (demo) {
      setStatus('joined');
      return;
    }
    const form = new FormData(e.currentTarget);
    setStatus('sending');
    let response;
    try {
      response = await fetch('/api/team-waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          website: form.get('website'),
          seats,
          locale,
          source,
        }),
      });
    } catch {
      setStatus('error');
      return;
    }
    if (response.status !== 204) {
      setStatus(response.status === 429 ? 'limit' : 'error');
      return;
    }
    setStatus('joined');
    event({
      action: 'team_waitlist_submit',
      params: { team_source: source, language: locale, team_size: seats },
    });
  };
  const canonical = getCanonicalUrl('/team', locale);
  return (
    <>
      <Head>
        <FaviconLinks />
        {demo && <meta name="robots" content="noindex,nofollow" />}
        <title>{t('title')}</title>
        <meta name="description" content={t('intro')} />
        <meta property="og:title" content={t('title')} />
        <meta property="og:description" content={t('intro')} />
        <meta property="og:url" content={canonical} />
        <link rel="canonical" href={canonical} />
        {getHreflangLinks('/team').map((link) => (
          <link key={link.hrefLang} rel="alternate" {...link} />
        ))}
        <link
          rel="alternate"
          hrefLang="x-default"
          href={getDefaultHreflangUrl('/team')}
        />
      </Head>
      <Header />
      <main className={styles.main}>
        <div className={styles.hero}>
          <div className={styles.intro}>
            <span className={styles.badge}>{t('soon')}</span>
            <h1>{t('headline')}</h1>
            <p>{t('intro')}</p>
          </div>
          <TeamExample />
          <div className={styles.signup}>
            {status === 'joined' ? (
              <div role="status" className={styles.success}>
                <h2>✓ {t(demo ? 'done' : 'success')}</h2>
                <p>{t(demo ? 'demo' : 'next')}</p>
              </div>
            ) : (
              <form
                method="post"
                action={demo ? undefined : '/api/team-waitlist'}
                onSubmit={submit}
              >
                <fieldset disabled={status === 'sending'}>
                  <legend>{t('estimate')}</legend>
                  <div className="grid grid-cols-2 gap-3">
                    {teamPlans.map((plan) => (
                      <label key={plan.seats} className={styles.plan}>
                        <input
                          type="radio"
                          name="seats"
                          required
                          value={plan.seats}
                          checked={seats === plan.seats}
                          onChange={() => {
                            setSeats(plan.seats);
                            if (!demo)
                              event({
                                action: 'team_plan_select',
                                params: {
                                  team_size: plan.seats,
                                  team_source: source,
                                  language: locale,
                                },
                              });
                          }}
                        />
                        <span>{t('people', { size: plan.seats })}</span>
                        <strong>{plan.price}</strong>
                      </label>
                    ))}
                  </div>
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    hidden
                  />
                  <div className={styles.email}>
                    <input
                      required
                      name={demo ? undefined : 'email'}
                      readOnly={demo}
                      value={demo ? 'demo@example.test' : undefined}
                      type="email"
                      aria-label={t('email')}
                      placeholder={t('email')}
                      maxLength={254}
                      pattern="[^\s@]+@[^\s@]+\.[^\s@]+"
                      autoComplete={demo ? 'off' : 'email'}
                    />
                    <button type="submit">
                      {status === 'sending'
                        ? t('sending')
                        : t(demo ? 'try' : 'submit')}
                    </button>
                  </div>
                </fieldset>
                {(status === 'error' || status === 'limit') && (
                  <div role="alert" className="text-red-700 my-2">
                    {t(status)}
                  </div>
                )}
                <small>
                  {t(demo ? 'demo' : 'notice')}{' '}
                  <Link href="/privacy-policy" className="underline">
                    {t('privacy')}
                  </Link>
                </small>
              </form>
            )}
          </div>
        </div>
        <section className={styles.steps}>
          <h2>{t('how')}</h2>
          <ol>
            {['collect', 'make', 'export'].map((step, i) => (
              <li key={step}>
                <b>0{i + 1}</b>
                <span>{t(step)}</span>
              </li>
            ))}
          </ol>
          <Link href="/ai-generator" className="underline underline-offset-4">
            {t('single')} →
          </Link>
        </section>
      </main>
      <Footer />
    </>
  );
}

export async function getStaticProps({ locale }: GetStaticPropsContext) {
  return {
    props: {
      demo:
        process.env.VERCEL_ENV === 'preview' ||
        process.env.TEAM_WAITLIST_ENABLED !== 'true',
      ...(await serverSideTranslations(locale || 'en', ['common', 'team'])),
    },
  };
}
