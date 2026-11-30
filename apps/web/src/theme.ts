import { theme, type MappingAlgorithm, type ThemeConfig } from 'antd';
import { useEffect, useState } from 'react';

/** 与登录页同一套。暗色算法会把近白主色漂成灰，所以在算法之后钉回这些值。 */
const bg = '#000000';
const panel = '#0b0e14';
const text = '#f0f6fc';
const muted = '#8b949e';
const faint = '#6e7681';
const border = '#30363d';
const input = '#010409';
const danger = '#f85149';
const button = '#f0f6fc';
const buttonText = '#010409';
const buttonHover = '#e4e4e7';
const buttonActive = '#d4d4d8';
const focusBorder = 'rgba(255,255,255,0.45)';
const hoverBorder = 'rgba(255,255,255,0.28)';
const focusRing = 'rgba(255,255,255,0.12)';
const wash = 'rgba(255,255,255,0.08)';
const washHover = 'rgba(255,255,255,0.04)';

const uiFont = "'Smiley Sans', 'PingFang SC', 'Noto Sans SC', sans-serif";

const inputTokens = {
  colorBgContainer: input,
  activeBorderColor: focusBorder,
  hoverBorderColor: hoverBorder,
  activeShadow: `0 0 0 3px ${focusRing}`,
  colorTextPlaceholder: faint,
};

const shellAlgorithm: MappingAlgorithm = (seed, mapToken) => {
  const derived = theme.darkAlgorithm(seed, mapToken);
  return {
    ...derived,
    colorPrimary: button,
    colorPrimaryHover: buttonHover,
    colorPrimaryActive: buttonActive,
    colorPrimaryBg: wash,
    colorPrimaryBgHover: 'rgba(255,255,255,0.12)',
    colorPrimaryBorder: hoverBorder,
    colorPrimaryBorderHover: focusBorder,
    colorLink: text,
    colorLinkHover: '#ffffff',
    colorLinkActive: buttonActive,
    colorError: danger,
    colorErrorHover: '#ff7b72',
    colorErrorActive: '#da3633',
    colorErrorBorder: 'rgba(248,81,73,0.55)',
    colorErrorBorderHover: '#ff7b72',
    colorErrorBg: 'rgba(248,81,73,0.12)',
    colorErrorBgHover: 'rgba(248,81,73,0.18)',
    colorInfo: muted,
    colorInfoBg: washHover,
    colorInfoBorder: border,
  };
};

export function shellTheme(reducedMotion: boolean): ThemeConfig {
  return {
    algorithm: shellAlgorithm,
    token: {
      colorPrimary: button,
      colorError: danger,
      colorInfo: muted,
      colorBgBase: bg,
      colorTextBase: text,
      fontFamily: uiFont,
      fontFamilyCode: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace",
      fontSize: 14,
      borderRadius: 6,
      motion: !reducedMotion,
      colorBgContainer: panel,
      colorBgElevated: panel,
      colorBgLayout: bg,
      colorText: text,
      colorTextSecondary: muted,
      colorTextTertiary: muted,
      colorTextQuaternary: faint,
      colorTextPlaceholder: faint,
      colorBorder: border,
      colorBorderSecondary: border,
      colorSplit: border,
      controlOutline: focusRing,
      controlOutlineWidth: 3,
      colorFillAlter: 'rgba(255,255,255,0.03)',
      boxShadow: 'none',
      boxShadowSecondary: 'none',
      boxShadowTertiary: 'none',
    },
    components: {
      Button: {
        primaryColor: buttonText,
        dangerColor: '#ffffff',
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
        fontWeight: 500,
        defaultColor: text,
        defaultBg: panel,
        defaultBorderColor: border,
        defaultHoverColor: text,
        defaultHoverBg: panel,
        defaultHoverBorderColor: focusBorder,
        defaultActiveColor: text,
        defaultActiveBg: input,
        defaultActiveBorderColor: buttonActive,
      },
      Input: {
        ...inputTokens,
        hoverBg: input,
        activeBg: input,
      },
      InputNumber: inputTokens,
      Mentions: inputTokens,
      DatePicker: {
        colorBgContainer: input,
        activeBorderColor: focusBorder,
        hoverBorderColor: hoverBorder,
        cellHoverBg: washHover,
        cellActiveWithRangeBg: wash,
      },
      Select: {
        selectorBg: input,
        colorBgContainer: input,
        activeBorderColor: focusBorder,
        hoverBorderColor: hoverBorder,
        activeOutlineColor: focusRing,
        optionSelectedBg: wash,
        optionSelectedColor: text,
        optionActiveBg: washHover,
      },
      Layout: {
        headerBg: panel,
        headerColor: text,
        bodyBg: bg,
        siderBg: panel,
        triggerBg: panel,
        triggerColor: muted,
        lightSiderBg: panel,
        lightTriggerBg: panel,
        lightTriggerColor: muted,
      },
      Menu: {
        darkItemBg: panel,
        darkItemColor: muted,
        darkItemHoverColor: text,
        darkItemHoverBg: washHover,
        darkItemSelectedColor: text,
        darkItemSelectedBg: wash,
        darkSubMenuItemBg: panel,
        darkPopupBg: panel,
        itemColor: muted,
        itemHoverColor: text,
        itemHoverBg: washHover,
        itemSelectedColor: text,
        itemSelectedBg: wash,
        activeBarBorderWidth: 0,
        groupTitleFontSize: 11,
        darkGroupTitleColor: muted,
        groupTitleColor: muted,
      },
      Table: {
        headerBg: 'rgba(255,255,255,0.03)',
        headerColor: muted,
        headerSplitColor: border,
        borderColor: border,
        rowHoverBg: washHover,
        colorBgContainer: panel,
      },
      Modal: {
        contentBg: panel,
        headerBg: panel,
        footerBg: panel,
        titleColor: text,
      },
      Drawer: {
        colorBgElevated: panel,
      },
      Dropdown: {
        colorBgElevated: panel,
      },
      Switch: {
        handleBg: buttonText,
      },
      Radio: {
        buttonSolidCheckedColor: buttonText,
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
