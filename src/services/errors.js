function domainError(message, code = 'DOMAIN_ERROR') {
  const error = new Error(code);
  error.userMessage = message;
  error.domainCode = code;
  return error;
}

module.exports = { domainError };
