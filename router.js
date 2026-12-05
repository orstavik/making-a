const ENDPOINT = Symbol("endpoint");
const ROLES = { PreAuth: "+", Auth: "#", PostAuth: "-", EndPoint: "=" };
const ROLE_NAMES = Object.fromEntries(Object.entries(ROLES).map(([name, symbol]) => [symbol, name]));

function matchPath(tree, segs, i) {
  if (i === segs.length)
    return tree[ENDPOINT];
  let res = tree[segs[i]] ?? tree[":param"];
  if (res &&= matchPath(res, segs, i + 1))
    return res;
  return tree["*"]?.[ENDPOINT];
}

function makeParams(names, segs) {
  const params = Object.create(null);
  for (let name in names)
    params[name] = name === "*" ? segs.slice(names[name]) : segs[names[name]];
  return params;
}

class Router {
  #flat = Object.create(null);
  #tree = Object.create(null);
  #flatTree = Object.create(null);

  constructor(routingTable, roles) {
    for (let [pathRaw, row] of Object.entries(routingTable)) {
      const func = Router.reduceFunc(row, roles);
      const segsRaw = pathRaw.split("/");
      let last = segsRaw.length - 1;
      const names = {};
      const segs = segsRaw.map((s, i) => {
        if (!s)
          throw new Error(`Empty path segment in "${pathRaw}".`);
        if (i === last && s === "*")
          return (names["*"] = i, "*");
        if (s[0] === ":" && s.length > 1)
          return (names[s.slice(1)] = i), ":param";
        if (s.includes("*") || s.includes(":"))
          throw new Error(`Path segment cannot contain "*" or ":" in "${pathRaw}": "/${s}/"`);
        return s;
      });
      if (Object.keys(names).length === 0) {
        this.#flat[pathRaw] = { func, names: {} };
        continue;
      }
      const treeNode = segs.reduce((tree, seg) => tree[seg] ??= Object.create(null), this.#tree);
      if (ENDPOINT in treeNode)
        throw new Error(`Router duality: ${pathRaw} vs ${treeNode[ENDPOINT].pathRaw}`);
      treeNode[ENDPOINT] = { func, names, pathRaw };
    }
  }

  /**
   * @param {string} path cannot start with '/', end with '*', or contain ':'.
   * @returns {func: value, params: {Object}}
   */
  match(path) {
    if (path in this.#flat)
      return { func: this.#flat[path].func, params: Object.create(null) };
    if (path.startsWith("/")) throw new Error(`Path cannot start with "/": ${path}`);
    if (path.endsWith("*")) throw new Error(`Path cannot end with "*": ${path}`);
    if (path.includes(":")) throw new Error(`Path cannot contain ":": ${path}`);
    const segs = path.split("/");
    const ep = matchPath(this.#tree, segs, 0);
    if (ep)
      return { ...ep, params: makeParams(ep.names, segs) };
  }

  /**
   * prints a simple list of all endPoints in alphabetical and priority order.
   */
  toString() {
    const sortable = s => s.replaceAll(":", "\uFFFE").replaceAll("*", "\uFFFF");
    return Object.entries({ ...this.#flat, ...this.#flatTree })
      .sort(([a], [b]) => (a = sortable(a)) < (b = sortable(b)) ? -1 : a > b ? 1 : 0)
      .map(([path, { func, names }]) => path + ": " + func.name + "[" + (names || "") + "]")
      .join("\n");
  }

  static reduceFunc(funcs, roles) {
    const endPoint = funcs.at(-1);
    // let name = ROLES.EndPoint + endPoint.name;
    return funcs.slice(0, -1).reduceRight((inner, decorator) => {
      let wrapped = decorator(inner);
      if (typeof wrapped !== "function")
        throw new Error(`Routing decorator "${decorator.name}" must return a function.`);
      if (wrapped === inner)
        return inner;
      return Object.defineProperty(wrapped, "name", { value: roles.get(decorator) + decorator.name });
    }, endPoint);
  }
}

function checkRoutingTable(routingTableOg, AUTHS) {
  if (!Array.isArray(AUTHS) || !AUTHS.length)
    throw new Error("AUTHS must be a non-empty array of auth wrappers.");
  const roles = new Map();
  for (let fn of AUTHS)
    roles.set(fn, ROLES.Auth);
  const Public = AUTHS[0];
  const routingTable = Object.fromEntries(Object.entries(routingTableOg).map(([path, row]) => {
    if (!Array.isArray(row))
      throw new Error(`Routing table "${path}" must be an array.`);
    row = row.filter(Boolean);
    const error = row.findIndex(fn => typeof fn !== "function" || !fn.name);
    if (error !== -1)
      throw new Error(`Routing table must contain only named functions : "${path}" index ${error}.`);

    const firstAuth = row.findIndex(fn => AUTHS.includes(fn));
    if (firstAuth === -1)
      throw new Error(`Routing table "${path}". Missing authWrapper.`);
    const lastAuth = row.findLastIndex(fn => AUTHS.includes(fn));
    const end = row.length - 1;
    if (lastAuth === end)
      throw new Error(`Routing table "${path}". Missing endPoint.`);
    const publicAuth = row.indexOf(Public);
    if (publicAuth !== -1 && firstAuth !== lastAuth)
      throw new Error(`Routing table "${path}" [${publicAuth}]. Public auth ("${Public.name}") is mixed with other auth wrappers.`);
    for (let i = 0; i < row.length; i++) {
      if (row.indexOf(row[i]) !== i)
        throw new Error(`Routing table "${path}" [${i}]. "${row[i].name}" is used multiple times.`);
      const type = i < firstAuth ? ROLES.PreAuth : i <= lastAuth ? ROLES.Auth : i < end ? ROLES.PostAuth : ROLES.EndPoint;
      const role = roles.get(row[i]);
      if (role && role !== type)
        throw new Error(`Routing table "${path}" [${i}]. "${row[i].name}" is positioned as ${ROLE_NAMES[type]}, but already used as ${ROLE_NAMES[role]}.`);
      if (type === ROLES.Auth && role !== ROLES.Auth)
        throw new Error(`Routing table "${path}" [${i}]. "${row[i].name}" is not explicitly registered as an AUTHS wrapper.`);
      roles.set(row[i], type);
    }
    return [path, row];
  }))
  return { roles, routingTable };
}

export function makeRouter(routingTableOg, auths) {
  const { roles, routingTable } = checkRoutingTable(routingTableOg, auths);
  return new Router(routingTable, roles);
}