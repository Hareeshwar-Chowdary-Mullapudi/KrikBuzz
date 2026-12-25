/**
 * Zod body-validation middleware.
 * On success, req.body is replaced with the parsed (and stripped) data,
 * so unknown/privileged fields never reach the services.
 * On failure: 400 with a readable message.
 */
function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const issue = result.error.issues[0];
      const field = issue.path.length ? `${issue.path.join('.')}: ` : '';
      return res.status(400).json({ error: `${field}${issue.message}` });
    }
    req.body = result.data;
    next();
  };
}

module.exports = { validate };
