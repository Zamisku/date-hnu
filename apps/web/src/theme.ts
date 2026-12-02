import { theme, type MappingAlgorithm, type ThemeConfig } from 'antd';
import { useEffect, useState } from 'react';
import type { ThemeMode } from './store/appearance';

const sans =
  "'Inter', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'HarmonyOS Sans SC', 'Hiragino Sans GB', 'Noto Sans SC', sans-serif";
const mono = "'JetBrains Mono', 'SFMono-Regular', ui-monospace, Menlo, Consolas, monospace";

const light = {
  canvas: '#ffffff',
  rail: '#f9f9f9',
  surface: '#ffffff',
  tinted: '#f5f5f5',
  ink: '#0d0d0d',
  ink2: '#5e5e66',
  ink3: '#76767e',
  hairline: 'rgba(0, 0, 0, 0.068)',
  hairlineStrong: 'rgba(0, 0, 0, 0.13)',
  hover: 'rgba(0, 0, 0, 0.036)',
  active: 'rgba(0, 0, 0, 0.058)',
  cta: '#141414',
  ctaHover: '#2b2b2b',
  ctaActive: '#000000',
  ctaFg: '#ffffff',
  danger: '#c83e3b',
  dangerHover: '#b13330',
  dangerActive: '#9a2b29',
  dangerBg: 'rgba(200, 62, 59, 0.08)',
  warn: '#b36f14',
  warnBg: 'rgba(179, 111, 20, 0.09)',
  ok: '#1e7f53',
  okBg: 'rgba(30, 127, 83, 0.09)',
  info: '#2563eb',
  infoBg: 'rgba(37, 99, 235, 0.08)',
  focus: 'rgba(13, 13, 13, 0.16)',
  shadowFloat: '0 2px 6px rgba(0, 0, 0, 0.04), 0 16px 40px rgba(0, 0, 0, 0.09), 0 0 0 1px rgba(0, 0, 0, 0.065)',
  shadowCard: '0 1px 2px rgba(0, 0, 0, 0.035), 0 0 0 1px rgba(0, 0, 0, 0.065)',
};

const dark = {
  canvas: '#1c1c1c',
  rail: '#141414',
  surface: '#242424',
  tinted: '#252525',
  ink: '#f0f0f0',
  ink2: '#9b9b9f',
  ink3: '#84848a',
  hairline: 'rgba(255, 255, 255, 0.075)',
  hairlineStrong: 'rgba(255, 255, 255, 0.15)',
  hover: 'rgba(255, 255, 255, 0.045)',
  active: 'rgba(255, 255, 255, 0.082)',
  cta: '#f0f0f0',
  ctaHover: '#ffffff',
  ctaActive: '#d8d8d8',
  ctaFg: '#121212',
  danger: '#e56b6f',
  dangerHover: '#f08a8d',
  dangerActive: '#c45458',
  dangerBg: 'rgba(229, 107, 111, 0.14)',
  warn: '#dca34a',
  warnBg: 'rgba(220, 163, 74, 0.14)',
  ok: '#4cb382',
  okBg: 'rgba(76, 179, 130, 0.14)',
  info: '#60a5fa',
  infoBg: 'rgba(96, 165, 250, 0.14)',
  focus: 'rgba(255, 255, 255, 0.18)',
  shadowFloat:
    '0 8px 24px rgba(0, 0, 0, 0.42), 0 24px 56px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
  shadowCard: '0 2px 6px rgba(0, 0, 0, 0.22), 0 0 0 1px rgba(255, 255, 255, 0.08)',
};

export function shellTheme(reducedMotion: boolean, mode: ThemeMode = 'light'): ThemeConfig {
  const palette = mode === 'dark' ? dark : light;
  const base = mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm;
  const pin: MappingAlgorithm = (seed, mapToken) => {
    const derived = base(seed, mapToken);
    return {
      ...derived,
      colorPrimary: palette.cta,
      colorPrimaryHover: palette.ctaHover,
      colorPrimaryActive: palette.ctaActive,
      colorPrimaryBg: palette.active,
      colorPrimaryBgHover: palette.hover,
      colorPrimaryBorder: palette.hairlineStrong,
      colorPrimaryBorderHover: palette.ink2,
      colorLink: palette.ink,
      colorLinkHover: palette.ctaHover,
      colorLinkActive: palette.ctaActive,
      colorError: palette.danger,
      colorErrorHover: palette.dangerHover,
      colorErrorActive: palette.dangerActive,
      colorErrorBg: palette.dangerBg,
      colorErrorBgHover: palette.dangerBg,
      colorErrorBorder: palette.danger,
      colorWarning: palette.warn,
      colorWarningBg: palette.warnBg,
      colorSuccess: palette.ok,
      colorSuccessBg: palette.okBg,
      colorInfo: palette.info,
      colorInfoBg: palette.infoBg,
      colorInfoBorder: palette.hairlineStrong,
      colorTextLightSolid: palette.ctaFg,
    };
  };

  const field = {
    colorBgContainer: palette.surface,
    activeBorderColor: palette.ink2,
    hoverBorderColor: palette.hairlineStrong,
    activeShadow: `0 0 0 3px ${palette.focus}`,
    colorTextPlaceholder: palette.ink3,
  };

  return {
    algorithm: pin,
    token: {
      colorPrimary: palette.cta,
      colorError: palette.danger,
      colorWarning: palette.warn,
      colorSuccess: palette.ok,
      colorInfo: palette.info,
      colorBgBase: palette.canvas,
      colorTextBase: palette.ink,
      colorTextLightSolid: palette.ctaFg,
      fontFamily: sans,
      fontFamilyCode: mono,
      fontSize: 14,
      borderRadius: 8,
      borderRadiusLG: 12,
      borderRadiusSM: 6,
      controlHeight: 36,
      lineWidth: 1,
      motion: !reducedMotion,
      colorBgContainer: palette.surface,
      colorBgElevated: palette.surface,
      colorBgLayout: palette.canvas,
      colorText: palette.ink,
      colorTextSecondary: palette.ink2,
      colorTextTertiary: palette.ink3,
      colorTextQuaternary: palette.ink3,
      colorTextPlaceholder: palette.ink3,
      colorBorder: palette.hairlineStrong,
      colorBorderSecondary: palette.hairline,
      colorSplit: palette.hairline,
      controlOutline: palette.focus,
      controlOutlineWidth: 3,
      colorFillAlter: palette.tinted,
      colorFillSecondary: palette.hover,
      boxShadow: palette.shadowCard,
      boxShadowSecondary: palette.shadowFloat,
      boxShadowTertiary: 'none',
    },
    components: {
      Button: {
        primaryColor: palette.ctaFg,
        dangerColor: '#ffffff',
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
        fontWeight: 500,
        defaultColor: palette.ink,
        defaultBg: palette.surface,
        defaultBorderColor: palette.hairlineStrong,
        defaultHoverColor: palette.ink,
        defaultHoverBg: palette.hover,
        defaultHoverBorderColor: palette.ink2,
        defaultActiveColor: palette.ink,
        defaultActiveBg: palette.active,
        defaultActiveBorderColor: palette.ink,
        borderRadius: 8,
        controlHeight: 36,
      },
      Input: {
        ...field,
        hoverBg: palette.surface,
        activeBg: palette.surface,
      },
      InputNumber: field,
      Mentions: field,
      DatePicker: {
        ...field,
        cellHoverBg: palette.hover,
        cellActiveWithRangeBg: palette.active,
      },
      Select: {
        selectorBg: palette.surface,
        colorBgContainer: palette.surface,
        activeBorderColor: palette.ink2,
        hoverBorderColor: palette.hairlineStrong,
        activeOutlineColor: palette.focus,
        optionSelectedBg: palette.active,
        optionSelectedColor: palette.ink,
        optionActiveBg: palette.hover,
      },
      Layout: {
        headerBg: palette.canvas,
        headerColor: palette.ink,
        bodyBg: palette.canvas,
        siderBg: palette.rail,
        triggerBg: palette.rail,
        triggerColor: palette.ink2,
        lightSiderBg: palette.rail,
        lightTriggerBg: palette.rail,
        lightTriggerColor: palette.ink2,
      },
      Menu: {
        itemBg: 'transparent',
        itemColor: palette.ink2,
        itemHoverColor: palette.ink,
        itemHoverBg: palette.hover,
        itemSelectedColor: palette.ink,
        itemSelectedBg: palette.active,
        activeBarBorderWidth: 0,
        groupTitleFontSize: 11,
        groupTitleColor: palette.ink3,
        darkItemBg: '#141414',
        darkItemColor: '#9b9b9f',
        darkItemHoverColor: '#f0f0f0',
        darkItemHoverBg: 'rgba(255, 255, 255, 0.045)',
        darkItemSelectedColor: '#f0f0f0',
        darkItemSelectedBg: 'rgba(255, 255, 255, 0.082)',
        darkSubMenuItemBg: '#141414',
        darkPopupBg: '#242424',
        darkGroupTitleColor: '#84848a',
        itemBorderRadius: 8,
      },
      Table: {
        headerBg: 'transparent',
        headerColor: palette.ink2,
        headerSplitColor: 'transparent',
        borderColor: palette.hairline,
        rowHoverBg: palette.hover,
        colorBgContainer: 'transparent',
        headerBorderRadius: 0,
      },
      Tabs: {
        inkBarColor: palette.ink,
        itemColor: palette.ink3,
        itemHoverColor: palette.ink2,
        itemActiveColor: palette.ink,
        itemSelectedColor: palette.ink,
        titleFontSize: 14,
      },
      Modal: {
        contentBg: palette.surface,
        headerBg: palette.surface,
        footerBg: palette.surface,
        titleColor: palette.ink,
        boxShadow: palette.shadowFloat,
      },
      Drawer: {
        colorBgElevated: palette.surface,
        boxShadow: palette.shadowFloat,
      },
      Popover: {
        colorBgElevated: palette.surface,
        boxShadow: palette.shadowFloat,
      },
      Dropdown: {
        colorBgElevated: palette.surface,
        boxShadow: palette.shadowFloat,
      },
      Switch: {
        handleBg: '#ffffff',
      },
      Radio: {
        buttonSolidCheckedColor: palette.ctaFg,
      },
      Descriptions: {
        labelBg: palette.tinted,
        labelColor: palette.ink2,
        titleColor: palette.ink,
        contentColor: palette.ink,
      },
    },
  };
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
