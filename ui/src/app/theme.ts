import { alpha, createTheme } from '@mui/material/styles';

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
    primary: {
      main: '#8b5cf6',
      light: '#a78bfa',
    },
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
          background: alpha('#8b5cf6', 0.45),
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
    MuiButton: {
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

