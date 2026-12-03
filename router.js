const ENDPOINT = Symbol("endpoint");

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
  for (let i = 0; i < names.length; i++)
    if (names[i])
      params[i] = params[names[i]] = segs[i];
  return params;
}

class Router {
  #flat = Object.create(null);
  #tree = Object.create(null);
  #flatTree = Object.create(null);

  constructor(routingTable, roles) {
    for (let [pathRaw, row] of Object.entries(routingTable)) {
      const func = Router.reduceFunc(row, roles);
      if (pathRaw.match(/^\/|\/$|\/\:\/|\*(?!$)/gi))
        throw new Error(`Path cannot start or end with "/", or contain "/:/" or "*": ${pathRaw}`);
      const segsRaw = pathRaw.split("/");
      const segs = segsRaw.map(s => s[0] === ":" ? ":param" : s);
      const path = segs.join("/");
      if (pathRaw === path && !path.endsWith("*")) {
        this.#flat[path] = { func, names: [] };
        continue;
      }
      const names = segsRaw.map(s => s[0] === ":" ? s.slice(1) : null);
      while (names.length && names.at(-1) == null) names.pop();
      const treeNode = segs.reduce((tree, seg) => tree[seg] ??= Object.create(null), this.#tree);
      if (ENDPOINT in treeNode)
        throw new Error(`Router duality: ${pathRaw} vs ${treeNode[ENDPOINT].pathRaw}`);
      this.#flatTree[path] = treeNode[ENDPOINT] = { func, names, path, pathRaw };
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
      return { func: ep.func, params: makeParams(ep.names, segs) };
  }

  /**
   * prints a simple list of all endPoints in alphabetical and priority order.
   */
  toString() {
    const sortable = (s) => s.replace(":", '\uFFFE').replace("*", '\uFFFF');
    return Object.entries({ ...this.#flat, ...this.#flatTree })
      .sort(([a], [b]) => (a = sortable(a)) < (b = sortable(b)) ? -1 : a > b ? 1 : 0)
      .map(([path, { func, names }]) => path + ": " + func.name + "[" + (names || "") + "]")
      .join("\n");
  }

  static PoisonEnv = new Proxy({}, { get: () => { throw new Error("Endpoint functions should never access env directly. All available env.resources should be set up under the state parameter."); } });
  static reduceFunc(funcs, roles) {
    const ROUTER_TYPES = {
      PreAuth: "+",
      Auth: "#",
      PostAuth: "-",
      EndPoint: "=",
    };

    const endPointOg = funcs.at(-1);
    function endPoint(arg) {
      Object.freeze(arg.state);
      arg.env = Router.PoisonEnv;
      return endPointOg(arg);
    }
    Object.defineProperty(endPoint, "name", { value: ROUTER_TYPES.EndPoint + endPointOg.name });

    return funcs.slice(0, -1).reduceRight((inner, wrapper) => {
      const wrapped = wrapper(inner);
      if (typeof wrapped !== "function")
        throw new Error(`Routing wrapper "${wrapper.name}" must return a function.`);
      const name = ROUTER_TYPES[roles.get(wrapper)] + wrapper.name + inner.name;
      return Object.defineProperty(wrapped, "name", { value: name });
    }, endPoint);
  }
}

function checkRoutingTable(routingTableOg, AUTHS) {
  const roles = new Map();
  for (let fn of AUTHS)
    roles.set(fn, "Auth");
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
      const type = i < firstAuth ? "PreAuth" : i <= lastAuth ? "Auth" : i < end ? "PostAuth" : "EndPoint";
      const role = roles.get(row[i]);
      if (role && role !== type)
        throw new Error(`Routing table "${path}" [${i}]. "${row[i].name}" is positioned as ${type}, but already used as ${role}.`);
      if (type === "Auth" && role !== "Auth")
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