var dep = require('./dep');

/**
 * @param {*} v
 * @returns {number}
 */
function toWhole(v) {
  return dep.trunc(Number(v));
}

module.exports = toWhole;
