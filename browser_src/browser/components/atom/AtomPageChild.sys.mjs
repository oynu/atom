/* ATOM Window Actor Child for about:home and about:newtab */

export class AtomPageChild extends JSWindowActorChild {
  actorCreated() {
    this._exportBridge();
  }

  handleEvent(event) {
    if (event.type === "DOMDocElementInserted") {
      this._exportBridge();
    }
  }

  _exportBridge() {
    let win = this.contentWindow;
    if (!win || win.wrappedJSObject?.atomQuery) {
      return;
    }

    Cu.exportFunction(
      (name, data) => {
        return new win.Promise((resolve, reject) => {
          let clonedData = data ? Cu.cloneInto(data, {}) : {};
          this.sendQuery(name, clonedData).then(
            res => resolve(Cu.cloneInto(res, win)),
            err => reject(new win.Error(String(err)))
          );
        });
      },
      win,
      { defineAs: "atomQuery" }
    );

    Cu.exportFunction(
      (name, data) => {
        let clonedData = data ? Cu.cloneInto(data, {}) : {};
        this.sendAsyncMessage(name, clonedData);
      },
      win,
      { defineAs: "atomSend" }
    );
  }
}
