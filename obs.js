export class Overlay {
  show(track,style) {
    this.data={track:track && {title:track.title,artist:track.artists,user:track.twitch_login,
      cover:track.cover_url},style};
    this.publish();
  }
  publish() {
    if (!this.data) return;
    if(this.data.track || this.hadTrack) this.remote?.send(this.data);
    this.hadTrack=!!this.data.track;
  }
}
