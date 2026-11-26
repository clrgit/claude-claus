// claude-shim.js - window.claude for artifact pages served by our own web
// server
//
// The pages published on claude.ai reach the platform through
// window.claude.use(name). This file, injected by install-artifact as the
// first script of the page, provides the two capabilities the review pages
// use: 'db', backed by /_api/ (artifact-api, a SQLite store), and
// 'downloads', a plain browser download. Every other capability resolves
// null, as an ungranted capability does on claude.ai, so the pages' own
// fallbacks apply. 'db' resolves null too when the API is unreachable or the
// artifact is registered without comments
//
// db: collection(name).doc(id).set/update/get/delete and
// collection(name).onSnapshot(next, error). A snapshot delivers
// {docs: [{id, data()}]} with every document of the collection; the first
// one at once, then the changes are polled every POLL ms with the version
// counter of the last response
//
// /claude

(function () {
  var script = document.currentScript;
  var name = script && script.getAttribute('data-artifact');
  var base = '/_api/' + encodeURIComponent(name || '') + '/';
  var POLL = 4000;

  function codeOf(status) {
    return status === 403 ? 'not_granted' : status === 404 ? 'not_found' : status === 413 ? 'too_large' : 'unavailable';
  }

  function request(method, path, body) {
    var options = { method: method, cache: 'no-store', headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(base + path, options).then(function (response) {
      if (!response.ok) {
        return response.json().catch(function () { return {}; }).then(function (payload) {
          throw { code: payload.code || codeOf(response.status), message: payload.message || response.statusText };
        });
      }
      return response.status === 204 ? null : response.json();
    });
  }

  function documentRef(collection, id) {
    var path = encodeURIComponent(collection) + '/' + encodeURIComponent(id);
    return {
      id: id,
      set: function (data) { return request('PUT', path, data).then(function () { return undefined; }); },
      update: function (data) { return request('PATCH', path, data).then(function () { return undefined; }); },
      delete: function () { return request('DELETE', path).then(function () { return undefined; }); },
      get: function () {
        return request('GET', path).then(function (doc) {
          return { id: id, exists: true, data: function () { return doc.data; } };
        }, function (error) {
          if (error && error.code === 'not_found') return { id: id, exists: false, data: function () { return undefined; } };
          throw error;
        });
      }
    };
  }

  function collectionRef(collection) {
    return {
      doc: function (id) { return documentRef(collection, id); },
      onSnapshot: function (next, error) {
        var since = 0, docs = {}, stopped = false, timer = null;
        function tick() {
          if (stopped) return;
          request('GET', encodeURIComponent(collection) + (since ? '?since=' + since : '')).then(function (result) {
            if (stopped) return;
            result.docs.forEach(function (doc) {
              if (doc.deleted) delete docs[doc.id]; else docs[doc.id] = doc.data;
            });
            since = result.version;
            next({
              docs: Object.keys(docs).map(function (id) {
                return { id: id, data: function () { return docs[id]; } };
              })
            });
          }, function (e) {
            if (!stopped && error) error(e);
          });
        }
        tick();
        timer = setInterval(tick, POLL);
        return function () { stopped = true; clearInterval(timer); };
      }
    };
  }

  var db = { collection: collectionRef };

  var downloads = {
    save: function (req) {
      var data = typeof req.data === 'string' ? req.data : JSON.stringify(req.data, null, 2);
      var blob = new Blob([data], { type: 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = req.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return Promise.resolve({ filename: req.filename });
    }
  };

  // The store is available when the API answers for this artifact and the
  // artifact accepts comments
  var ready = name
    ? request('GET', '').then(function (info) { return info.comments !== 'none'; }, function () { return false; })
    : Promise.resolve(false);

  window.claude = {
    use: function (capability) {
      if (capability === 'db') return ready.then(function (ok) { return ok ? db : null; });
      if (capability === 'downloads') return Promise.resolve(downloads);
      return Promise.resolve(null);
    }
  };
})();
