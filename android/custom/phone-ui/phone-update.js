(function () {
  'use strict';
  var panel = document.getElementById('updates');
  if (!panel) return;
  panel.innerHTML = '<h2>应用更新</h2><p>选择不超过 50 MiB、仅包含一个 APK 的 ZIP。验证通过后自动提交电视系统安装器，请在电视上完成系统确认。</p><form id="update-form"><label>ZIP 更新文件<input id="update-file" type="file" accept=".zip,application/zip"></label><button id="update-send" type="submit">上传并安装</button><button id="update-cancel" type="button" disabled>取消上传</button></form><progress id="update-progress" max="100" value="0"></progress><p id="update-message" role="status" aria-live="polite"></p>';
  var authorize = document.createElement('button'); authorize.type = 'button'; authorize.textContent = '申请电视更新授权';
  authorize.onclick = function () { window.HongguoPhone.manage('updateAuthorize', {}, function (r) { document.getElementById('update-message').textContent = r.ok ? r.message : r.error; }); };
  panel.insertBefore(authorize, panel.firstChild);
  var fileInput = document.getElementById('update-file');
  var send = document.getElementById('update-send'), cancel = document.getElementById('update-cancel');
  var progress = document.getElementById('update-progress'), message = document.getElementById('update-message');
  var task = null, busy = false, stopping = false, pending = false, finishing = false, timer;
  function manage(action, extra, done) { window.HongguoPhone.manage(action, extra || {}, done); }
  function controls(value) { busy = value; fileInput.disabled = value; send.disabled = value; cancel.disabled = !value; }
  function stop(text) { controls(false); task = null; stopping = false; message.textContent = text; }
  function cancelUpload() {
    if (!task || (pending && !finishing)) return;
    pending = true;
    manage('updateCancel', { id: task.id }, function (result) {
      pending = false;
      if (result.ok) stop('更新已取消');
      else { message.textContent = result.error || '取消状态未知，请查看电视'; cancel.disabled = false; }
    });
  }
  function poll() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      manage('updateStatus', {}, function (result) {
        if (!result.ok) { message.textContent = result.error || '无法查询安装状态，请查看电视'; controls(false); return; }
        message.textContent = result.message || '请查看电视上的安装结果';
        if (result.state === 'installing' || result.state === 'verifying') poll();
        else stop(message.textContent);
      });
    }, 2500);
  }
  function finish() {
    if (stopping) { cancelUpload(); return; }
    pending = true; finishing = true; message.textContent = '上传完成，电视正在解压和校验…';
    manage('updateFinish', { id: task.id }, function (result) {
      pending = false;
      finishing = false;
      // Never retry finish: a timed-out request may already have submitted installation.
      cancel.disabled = true;
      if (!result.ok) message.textContent = result.error || '提交结果未知，正在查询电视状态…';
      else message.textContent = result.message;
      poll();
    });
  }
  function next(file, offset) {
    if (stopping) { cancelUpload(); return; }
    if (offset >= file.size) { finish(); return; }
    var reader = new FileReader(); pending = true;
    reader.onerror = function () { pending = false; stopping = true; message.textContent = '无法读取文件'; cancelUpload(); };
    reader.onload = function () {
      pending = false;
      if (stopping) { cancelUpload(); return; }
      var encoded = String(reader.result).split(',')[1];
      var end = Math.min(file.size, offset + 8192), retried = false;
      function failed(text) { stopping = true; message.textContent = text || '上传中断'; cancelUpload(); }
      function accepted(received) {
        if (received !== end) { failed('电视返回的上传进度不一致'); return; }
        progress.value = Math.floor(received * 100 / file.size);
        message.textContent = '正在上传 ' + progress.value + '%';
        setTimeout(function () { if (task) next(file, received); }, 100);
      }
      function sendChunk() {
        if (!task) return;
        if (stopping) { cancelUpload(); return; }
        pending = true;
        manage('updateChunk', { id: task.id, offset: offset, data: encoded }, function (result) {
          pending = false;
          if (stopping) { cancelUpload(); return; }
          if (result.ok) { accepted(result.received); return; }
          // An unanswered chunk may have been written. Reconcile before one bounded resend.
          pending = true;
          setTimeout(function () {
            manage('updateStatus', {}, function (status) {
              pending = false;
              if (stopping) { cancelUpload(); return; }
              if (!status.ok || !task || status.id !== task.id || status.state !== 'uploading') { failed(result.error); return; }
              if (status.received === end) { accepted(end); return; }
              if (status.received === offset && !retried) {
                retried = true;
                setTimeout(sendChunk, 100);
                return;
              }
              failed(result.error || '上传进度不一致，请重新上传');
            });
          }, 100);
        });
      }
      sendChunk();
    };
    reader.readAsDataURL(file.slice(offset, Math.min(file.size, offset + 8192)));
  }
  document.getElementById('update-form').onsubmit = function (event) {
    event.preventDefault(); if (busy) return;
    var file = fileInput.files[0];
    if (!file || !/\.zip$/i.test(file.name) || file.size <= 0 || file.size > 50 * 1024 * 1024) { message.textContent = '请选择不超过 50 MiB 的 ZIP 文件'; return; }
    clearTimeout(timer); stopping = false; controls(true); progress.value = 0; pending = true;
    manage('updateStart', { name: file.name, size: file.size }, function (result) {
      pending = false;
      if (!result.ok) { stop(result.error || '无法开始上传'); return; }
      task = { id: result.id }; next(file, 0);
    });
  };
  window.HongguoPhoneUpdate = { refresh: function () { if (busy) return; manage('updateStatus', {}, function (result) { if (!result.ok) { message.textContent = result.error; return; } message.textContent = (result.installedVersion ? '当前版本 ' + result.installedVersion + ' · ' : '') + (result.message || '请选择 ZIP 更新文件'); if (result.state === 'installing' || result.state === 'verifying') poll(); }); } };
  cancel.onclick = function () { stopping = true; cancel.disabled = true; message.textContent = '正在取消…'; cancelUpload(); };
}());
