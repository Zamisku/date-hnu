/** 3–32 Unicode characters: Latin letters, digits, underscore, or CJK (Han). */
export const USERNAME_RULE = /^[\p{Script=Han}A-Za-z0-9_]{3,32}$/u;
export const USERNAME_MSG = '用户名需为 3-32 个字符，可为字母、数字、下划线或中文';
