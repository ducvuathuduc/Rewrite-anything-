var dep = require('./dep');

module.exports = function (v) {
  return typeof v === 'string' ? toLen(v) : -1;
};

/**
 * @param {string} s
 * @return {number}
 */
function toLen(s) {
  return dep.count(s);
}
