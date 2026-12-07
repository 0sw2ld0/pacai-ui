// react-test-renderer necesita saber que corre dentro de act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-test-renderer avisa de que está en desuso; en estas pruebas no aporta nada.
const warn = console.error;
console.error = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes('react-test-renderer is deprecated')) return;
  warn(...args);
};
