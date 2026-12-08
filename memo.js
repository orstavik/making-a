class AsyncMemoStore extends Map {

  constructor(maxEntries, cap) {
    super();
    this.maxEntries = maxEntries;
    this.cap = cap;
  }
  getOrSet(key, cb) {
    if (this.has(key))
      return this.get(key);
    let promiseOrValue = cb();
    if (typeof promiseOrValue?.then === "function")
      promiseOrValue = promiseOrValue.then(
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
    if (this.maxEntries && this.size >= this.maxEntries)
      while (this.size >= this.cap)
        this.delete(this.keys().next().value);
    this.set(key, promiseOrValue);
    return promiseOrValue;
  }
}

class AsyncMemoStoreWithTtl extends Map {

  constructor(maxEntries, cap, ttl) {
    super();
    this.maxEntries = maxEntries;
    this.cap = cap;
    this.TTL = ttl;
  }

  getOrSet(key, cb, now = Date.now()) {
    const entry = this.get(key);
    if (entry?.ttl > now)
      return entry.value;
    if (entry)
      this.delete(key);
    const promiseOrValue = cb();
    if (typeof promiseOrValue?.then === "function")
      promiseOrValue = promiseOrValue.then(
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
    if (!entry && this.maxEntries && this.size >= this.maxEntries)
      while (this.size >= this.cap)
        this.delete(this.keys().next().value);
    this.set(key, { ttl: this.TTL + now, value: promiseOrValue });
    return promiseOrValue;
  }
}

function checkOptions({ maxEntries, ttl, cap }) {
  if (ttl == null && maxEntries == null)
    throw new SyntaxError("memoizer must get a ttl or maxEntries option.");
  if (maxEntries == null && cap != null)
    throw new SyntaxError("memoizer cap option cannot be set without maxEntries.");
  if (ttl != null && (!Number.isInteger(ttl) || ttl <= 0))
    throw new SyntaxError("memoizer ttl must be a positive integer.");
  if (maxEntries == null)
    return { ttl };
  if (!Number.isInteger(maxEntries) || maxEntries <= 0)
    throw new SyntaxError("memoizer maxEntries must be a positive integer.");
  cap ??= Math.max(1, Math.floor(maxEntries * 0.9));
  if (!Number.isInteger(cap) || cap <= 0 || cap > maxEntries)
    throw new SyntaxError("memoizer cap must be a positive integer and less than or equals maxEntries.");
  return { ttl, cap, maxEntries };
}

/**
 * 
 * @param {Function} fn the function to memoize. It must take at least one argument, which will be used as the key for memoization.
 * @param {{maxEntries?: number, ttl?: number, cap?: number}} ttlOrMaxEntries in milliseconds or number of entries. One option must be provided. cap is 90% by default.
 * @returns 
 */
export function memoizeFirstArg(fn, options = {}) {
  const { ttl, maxEntries, cap } = checkOptions(options);
  const fnName = fn.name + "Memo";
  const memo = ttl != null ? new AsyncMemoStoreWithTtl(maxEntries, cap, ttl) : new AsyncMemoStore(maxEntries, cap);
  return {
    [fnName]: function (key, ...rest) {
      return memo.getOrSet(key, () => fn(key, ...rest));
    }
  }[fnName];
}

export function memoizeArgsJson(fn, options = {}) {
  const { ttl, maxEntries, cap } = checkOptions(options);
  const fnName = fn.name + "Memo";
  const memo = ttl != null ? new AsyncMemoStoreWithTtl(maxEntries, cap, ttl) : new AsyncMemoStore(maxEntries, cap);
  return {
    [fnName]: function (...args) {
      return memo.getOrSet(JSON.stringify(args), () => fn(...args));
    }
  }[fnName];
}