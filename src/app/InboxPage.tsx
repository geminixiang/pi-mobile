import mascot from "pi-mobile-ui/candy/mascot.svg";

export function InboxPage() {
	return (
		<section className="tab-page inbox-page" aria-labelledby="inbox-heading">
			<header className="tab-head">
				<h1 id="inbox-heading">收件匣</h1>
			</header>
			<div className="inbox-empty">
				<img src={mascot} alt="" />
				<p>還沒有回條</p>
			</div>
		</section>
	);
}
