import { alpha, createTheme } from '@mui/material/styles';

const primary = {
  main: '#8b5cf6',
  light: '#a78bfa',
  dark: '#7c3aed',
};

const dropdownPaper = {
  elevation: 8,
  sx: {
    my: 0.5,
    bgcolor: '#1e293b',
    border: `1px solid ${alpha('#94a3b8', 0.4)}`,
  },
};

export const appTheme = createTheme({
  cssVariables: true,
  focusVisible: true,
  palette: {
    mode: 'dark',
    primary,
    secondary: {
      main: '#22d3ee',
    },
    success: {
      main: '#34d399',
    },
    warning: {
      main: '#fbbf24',
    },
    error: {
      main: '#fb7185',
    },
    background: {
      default: '#070a12',
      paper: '#101522',
    },
    divider: alpha('#94a3b8', 0.18),
  },
  shape: {
    borderRadius: 12,
  },
  typography: {
    fontFamily:
      'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    h6: {
      fontWeight: 700,
      letterSpacing: '-0.02em',
    },
    button: {
      fontWeight: 650,
      textTransform: 'none',
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          minWidth: 320,
        },
        '::selection': {
          background: alpha(primary.main, 0.45),
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
        },
      },
    },
    MuiSelect: {
      defaultProps: {
        MenuProps: { slotProps: { paper: dropdownPaper } },
      },
    },
    MuiAutocomplete: {
      defaultProps: {
        slotProps: { paper: dropdownPaper },
      },
    },
    MuiLink: {
      styleOverrides: { root: { color: primary.light } },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: { '&.Mui-focused:not(.Mui-error)': { color: primary.light } },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          variants: [
            {
              props: { color: 'primary', variant: 'text' },
              style: { color: primary.light },
            },
            {
              props: { color: 'primary', variant: 'outlined' },
              style: { color: primary.light },
            },
            {
              props: { color: 'primary', variant: 'contained' },
              style: {
                backgroundColor: primary.dark,
                '&:hover': { backgroundColor: '#6d28d9' },
              },
            },
          ],
        },
      },
      defaultProps: {
        disableElevation: true,
        disableFocusRipple: true,
      },
    },
    MuiIconButton: {
      defaultProps: { disableFocusRipple: true },
    },
    MuiToggleButton: {
      defaultProps: { disableFocusRipple: true },
    },
    MuiTooltip: {
      defaultProps: {
        arrow: true,
      },
    },
  },
});

