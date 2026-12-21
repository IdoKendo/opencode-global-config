export const retry = status => status === 401 || status >= 500;
