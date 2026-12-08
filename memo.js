const isThenable = obj => typeof obj?.then === "function";

class AsyncMemoStore extends Map {

  getOrSet(key, cb, cap) {
    if (this.has(key))
      return this.get(key);
    const promiseOrValue = cb();
    this.set(key, promiseOrValue);
    if (cap)
      while (this.size >= cap)
        this.delete(this.keys().next().value);
    return (!isThenable(promiseOrValue)) ?
      promiseOrValue :
      promiseOrValue.then(
        res => {
          const valueCached = this.get(key);
          if (valueCached === promiseOrValue) //is always true, unless the promise was replaced by another one before it resolved.
            this.set(key, res);
          return res;
        },
        rej => {
          const valueCached = this.get(key);
          if (valueCached === promiseOrValue) //is always true, unless the promise was replaced by another one before it rejected.
            this.delete(key);
          throw rej;
        }
      );
  }
}

class AsyncMemoStoreWithTtl extends Map {

  constructor(ttl) {
    super();
    this.TTL = ttl;
  }

  getOrSet(key, cb, now = Date.now(), cap) {
    const entry = this.get(key);
    if (entry?.ttl > now)
      return entry.value;
    if (entry)
      this.delete(key);
    const promiseOrValue = cb();
    this.set(key, { ttl: this.TTL + now, value: promiseOrValue });
    if (cap && !entry)
      while (this.size >= cap)
        this.delete(this.keys().next().value);
    return (!isThenable(promiseOrValue)) ?
      promiseOrValue :
      promiseOrValue.then(
        res => {
          const valueCached = this.get(key);
          if (valueCached?.value === promiseOrValue) //is always true, unless the promise was replaced by another one before it resolved.
            valueCached.value = res;
          return res;
        },
        rej => {
          const valueCached = this.get(key);
          if (valueCached?.value === promiseOrValue) //is always true, unless the promise was replaced by another one before it rejected.
            this.delete(key);
          throw rej;
        }
      );
  }
}

function checkOptions({ maxEntries, ttl, cap = Math.floor(maxEntries * 0.9) }) {
  if (ttl == null && maxEntries == null)
    throw new SyntaxError("memoizeFirstArg must be called with either ttl or maxEntries options.");
  if (maxEntries == null && cap != null)
    throw new SyntaxError("cap cannot be set without maxEntries.");
  if (ttl != null && (!Number.isInteger(ttl) || ttl <= 0))
    throw new SyntaxError("ttl must be a positive integer.");
  if (maxEntries != null && (!Number.isInteger(maxEntries) || maxEntries <= 0))
    throw new SyntaxError("maxEntries must be a positive integer.");
  if (cap != null && (!Number.isInteger(cap) || cap < 0 || cap < maxEntries))
    throw new SyntaxError("cap must be an integer >= 0 and < maxEntries positive integer and less than maxEntries.");
  return { ttl, cap };
}

/**
 * 
 * @param {Function} fn the function to memoize. It must take at least one argument, which will be used as the key for memoization.
 * @param {{maxEntries?: number, ttl?: number, killCount?: number}} ttlOrMaxEntries in milliseconds or number of entries. One option must be provided. killCount is 10% by default.
 * @returns 
 */
export function memoizeFirstArg(fn, options = {}) {
  const { ttl, cap } = checkOptions(options);
  const fnName = fn.name + "Memo";
  const memo = ttl != null ? new AsyncMemoStoreWithTtl(ttl) : new AsyncMemoStore();
  return {
    [fnName]: function (key, ...rest) {
      return memo.getOrSet(key, () => fn(key, ...rest), cap);
    }
  }[fnName];
}

export function memoizeArgsJson(fn, options = {}) {
  const { ttl, cap } = checkOptions(options);
  const fnName = fn.name + "Memo";
  const memo = ttl != null ? new AsyncMemoStoreWithTtl(ttl) : new AsyncMemoStore();
  return {
    [fnName]: function (...args) {
      return memo.getOrSet(JSON.stringify(args), () => fn(...args), cap);
    }
  }[fnName];
}