import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { DotMatrixMark, MoonIcon, SunIcon } from '../components/Icons';
import { LoginStageVideo } from '../components/LoginStageVideo';
import { prefetchConsoleData, runLoginTransition } from '../lib/login-transition';
import { applyThemeToDocument, useAppearance } from '../store/appearance';
import { useAuth } from '../store/auth';
import { USERNAME_MSG, USERNAME_RULE } from '../lib/username';
import styles from './LoginPage.module.css';
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STUDENT_NO_RULE = /^[A-Za-z0-9]{4,32}$/;

type Mode = 'login' | 'register';

export function LoginPage() {
  const login = useAuth((s) => s.login);
  const register = useAuth((s) => s.register);
  const user = useAuth((s) => s.user);
  const ready = useAuth((s) => s.ready);
  const themeMode = useAppearance((s) => s.themeMode);
  const toggleTheme = useAppearance((s) => s.toggleTheme);
  const navigate = useNavigate();
  const queryClient = useContext(QueryClientContext);
  const usernameRef = useRef<HTMLInputElement>(null);
  const transitioningRef = useRef(false);

  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [titleRevealed, setTitleRevealed] = useState(false);

  const revealTitle = useCallback(() => {
    setTitleRevealed(true);
  }, []);

  useEffect(() => {
    if (user && !transitioningRef.current) navigate('/', { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = '大数据实验室项目管理平台';
    const html = document.documentElement;
    const previousBg = html.style.background;
    const previousScheme = html.style.colorScheme;
    const hadTheme = html.hasAttribute('data-theme');
    const previousTheme = html.dataset.theme;
    applyThemeToDocument(themeMode);
    return () => {
      document.title = previousTitle;
      html.style.background = previousBg;
      html.style.colorScheme = previousScheme;
      if (hadTheme && previousTheme) html.dataset.theme = previousTheme;
      else delete html.dataset.theme;
    };
  }, [themeMode]);

  useEffect(() => {
    if (ready && !user) usernameRef.current?.focus();
  }, [ready, user, mode]);

  function switchMode() {
    setMode((m) => (m === 'login' ? 'register' : 'login'));
    setError('');
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const next =
      mode === 'login'
        ? validateLogin(studentNo, password)
        : validateRegister(username, email, studentNo, password, confirm);
    if (next) {
      setError(next);
      return;
    }
    setError('');
    setPending(true);
    transitioningRef.current = true;
    setTransitioning(true);
    try {
      if (mode === 'login') await login(studentNo, password);
      else await register(username, email, studentNo, password);
      prefetchConsoleData(queryClient);
      runLoginTransition(() => {
        navigate('/', { replace: true });
      });
    } catch (err) {
      transitioningRef.current = false;
      setTransitioning(false);
      setError(friendlyError(errorMessage(err, mode === 'login' ? '登录失败' : '注册失败')));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.page}>
      <section className={styles.stage}>
        <LoginStageVideo themeMode={themeMode} onRevealTitle={revealTitle} />
        <div className={styles.topbar}>
          <div className={styles.mark}>
            <DotMatrixMark className={styles.brandMarkIcon} />
            <span className={styles.lab}>BIG DATA LAB</span>
          </div>
          <button
            type="button"
            className={`icon-btn ${styles.themeBtn}`}
            aria-label="切换主题"
            title="切换浅色 / 哑光暗色"
            onClick={() => toggleTheme()}
          >
            {themeMode === 'dark' ? <MoonIcon /> : <SunIcon />}
          </button>
        </div>
        <div className={styles.hero}>
          <h1
            className={`${styles.title} ${titleRevealed ? styles.titleVisible : styles.titleHidden}`}
            data-revealed={titleRevealed ? 'true' : 'false'}
          >
            大数据实验室项目管理平台
          </h1>
        </div>
      </section>
      <div className={styles.formSide}>
        {ready && (!user || transitioning) ? (
          <form className={styles.form} onSubmit={onSubmit} noValidate>
            <h2 className={styles.heading}>{mode === 'login' ? '登录' : '注册'}</h2>
            {mode === 'login' ? (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="studentNo">
                  学号
                </label>
                <input
                  ref={usernameRef}
                  id="studentNo"
                  className={styles.control}
                  name="studentNo"
                  autoComplete="username"
                  spellCheck={false}
                  placeholder="请输入学号"
                  value={studentNo}
                  onChange={(e) => setStudentNo(e.target.value)}
                />
              </div>
            ) : (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="username">
                  用户名
                </label>
                <input
                  ref={usernameRef}
                  id="username"
                  className={styles.control}
                  name="username"
                  autoComplete="username"
                  spellCheck={false}
                  placeholder="请输入用户名"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            )}
            {mode === 'register' ? (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="email">
                  邮箱
                </label>
                <input
                  id="email"
                  className={styles.control}
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="请输入邮箱"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            ) : null}
            {mode === 'register' ? (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="studentNo">
                  学号
                </label>
                <input
                  id="studentNo"
                  className={styles.control}
                  name="studentNo"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="请输入学号"
                  value={studentNo}
                  onChange={(e) => setStudentNo(e.target.value)}
                />
              </div>
            ) : null}
            <div className={styles.field}>
              <label className={styles.label} htmlFor="password">
                密码
              </label>
              <PasswordField
                id="password"
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder="请输入密码"
                value={password}
                shown={showPassword}
                onChange={setPassword}
                onToggle={() => setShowPassword((v) => !v)}
              />
            </div>
            {mode === 'register' ? (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="confirm">
                  确认密码
                </label>
                <PasswordField
                  id="confirm"
                  name="confirm"
                  autoComplete="new-password"
                  placeholder="请再次输入密码"
                  value={confirm}
                  shown={showConfirm}
                  onChange={setConfirm}
                  onToggle={() => setShowConfirm((v) => !v)}
                />
              </div>
            ) : null}
            <p className={styles.error} role="alert" aria-live="polite">
              {error}
            </p>
            <button className={styles.submit} type="submit" disabled={pending}>
              {mode === 'login' ? '登录' : '注册'}
            </button>
            <p className={styles.switch}>
              {mode === 'login' ? '没有账号？' : '已有账号？'}
              <button className={styles.switchAction} type="button" onClick={switchMode}>
                {mode === 'login' ? '注册' : '登录'}
              </button>
            </p>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function PasswordField({
  id,
  name,
  autoComplete,
  placeholder,
  value,
  shown,
  onChange,
  onToggle,
}: {
  id: string;
  name: string;
  autoComplete: string;
  placeholder: string;
  value: string;
  shown: boolean;
  onChange: (value: string) => void;
  onToggle: () => void;
}) {
  return (
    <div className={styles.secret}>
      <input
        id={id}
        className={styles.control}
        name={name}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className={styles.eye} aria-label={shown ? '隐藏密码' : '显示密码'} onClick={onToggle}>
        {shown ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  );
}

function EyeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4S1.5 8 1.5 8Z" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="1.7" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 2.5 14 13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M6.2 6.4A2.2 2.2 0 0 0 8 10.2c.4 0 .8-.1 1.1-.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M3.1 4.8C1.9 5.9 1.2 7.2 1.2 8c0 0 2.4 4 6.8 4 .8 0 1.6-.1 2.3-.4M6.6 4.2A8 8 0 0 1 8 4c4.4 0 6.8 4 6.8 4-.4.7-1.1 1.6-2.1 2.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function friendlyError(message: string) {
  return message
    .replace(/已存在相同的 username/g, '已存在相同的用户名')
    .replace(/已存在相同的 email/g, '已存在相同的邮箱')
    .replace(/已存在相同的 student_no/g, '已存在相同的学号')
    .replace(/已存在相同的 studentNo/g, '已存在相同的学号');
}

function validateLogin(studentNo: string, password: string) {
  if (!studentNo.trim()) return '请输入学号';
  if (!password) return '请输入密码';
  return '';
}

function validateRegister(
  username: string,
  email: string,
  studentNo: string,
  password: string,
  confirm: string,
) {
  if (!USERNAME_RULE.test(username)) return USERNAME_MSG;
  if (!EMAIL_RULE.test(email)) return '请输入有效的邮箱';
  if (!STUDENT_NO_RULE.test(studentNo)) return '学号需为 4-32 位字母或数字';
  if (!PASSWORD_RULE.test(password)) return '密码至少 8 位，且同时包含字母和数字';
  if (password !== confirm) return '两次输入的密码不一致';
  return '';
}
